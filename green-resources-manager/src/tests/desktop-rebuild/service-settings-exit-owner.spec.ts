import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import SettingsView from '../../pages/SettingsView.vue'
import FunUI from '../../fun-ui'
import i18n from '../../locales'
import saveManager from '../../utils/SaveManager'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { EventEmitter } from 'node:events'
import PetSettings from '../../components/settings/PetSettings.vue'
import UpdateSettings from '../../components/settings/UpdateSettings.vue'

vi.mock('../../utils/NotificationService', () => ({ default: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), autoSaveSettings: vi.fn() } }))
vi.mock('../../utils/SaveManager', () => ({ default: { saveSettings: vi.fn(), loadSettings: vi.fn(), setDataDirectory: vi.fn() } }))
const wrappers: VueWrapper[] = []
const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
function deferred() {
  let resolve!: (value: any) => void
  let reject!: (reason: any) => void
  const promise = new Promise<any>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function fixture(component: any, overrides: any = {}) {
  const events = new EventEmitter()
  const api: any = {
    isPetWindowVisible: vi.fn().mockResolvedValue({ visible: false }),
    togglePetWindow: vi.fn().mockResolvedValue({ success: true, visible: true }),
    checkForUpdates: vi.fn().mockResolvedValue({ success: false, error: 'Private build updates disabled' }),
    openExternal: vi.fn().mockResolvedValue({ success: true }), ...overrides
  }
  for (const event of ['Checking', 'Available', 'NotAvailable', 'Error']) {
    api['onUpdate' + event] = (callback: (...args: any[]) => void) => {
      events.on(event, callback)
      return () => events.removeListener(event, callback)
    }
  }
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
  const wrapper = mount(component, { props: { settings: {} }, global: { plugins: [i18n], stubs: { SettingToggle: true, AppIcon: true } } })
  wrappers.push(wrapper)
  return { wrapper, vm: wrapper.vm as any, api, events }
}
afterEach(async () => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  await flushPromises()
  vi.useRealTimers()
  vi.restoreAllMocks()
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else Reflect.deleteProperty(window, 'electronAPI')
})

describe('Pet and Updates native service exit owners', () => {
  it.each([PetSettings, UpdateSettings])('validates lifecycle, coalesces, aborts and commits %s', async component => {
    const { vm } = fixture(component)
    await flushPromises()
    for (const id of ['', ' bad', 'bad ', 'x'.repeat(129)]) {
      expect(await vm.prepareExit(id)).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
    }
    expect(await vm.commitExit('none')).toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
    const first = vm.prepareExit('one')
    expect(vm.prepareExit('one')).toBe(first)
    expect(await vm.prepareExit('busy')).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    expect(await first).toEqual({ ok: true })
    expect(vm.abortExit('one')).toEqual({ ok: true })
    expect(await vm.prepareExit('one')).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    expect(await vm.prepareExit('two')).toEqual({ ok: true })
    expect(await vm.commitExit('two')).toEqual({ ok: true })
    expect(await vm.commitExit('two')).toEqual({ ok: true })
    expect(await vm.prepareExit('three')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
  })
  it('serializes accepted visibility and repeated toggles, draining across abort/retry', async () => {
    const read = deferred(), toggle = deferred()
    const f = fixture(PetSettings, { isPetWindowVisible: vi.fn(() => read.promise), togglePetWindow: vi.fn().mockReturnValueOnce(toggle.promise).mockResolvedValue({ success: true, visible: false }) })
    f.vm.onPetWindowToggle(true)
    f.vm.onPetWindowToggle(false)
    const old = f.vm.prepareExit('old')
    f.vm.onPetWindowToggle(true)
    expect(f.vm.abortExit('old')).toEqual({ ok: true })
    expect(await old).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    let ready = false
    const retry = f.vm.prepareExit('retry').then((r: any) => { ready = true; return r })
    await flushPromises()
    expect(f.api.togglePetWindow).not.toHaveBeenCalled()
    read.resolve({ visible: false }); await flushPromises()
    expect(f.api.togglePetWindow).toHaveBeenCalledTimes(1)
    expect(ready).toBe(false)
    toggle.resolve({ success: true, visible: true })
    expect(await retry).toEqual({ ok: true })
    expect(f.api.togglePetWindow).toHaveBeenCalledTimes(2)
    expect(f.vm.petWindowVisible).toBe(false)
  })
  it('suppresses Pet late IPC reconciliation after unmount and settles preparation', async () => {
    const toggle = deferred()
    const f = fixture(PetSettings, { togglePetWindow: () => toggle.promise })
    await flushPromises()
    f.vm.onPetWindowToggle(true); await flushPromises()
    const preparation = f.vm.prepareExit('gone')
    f.wrapper.unmount()
    expect(await preparation).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    toggle.resolve({ success: true, visible: false }); await flushPromises()
    expect(f.vm.petWindowVisible).toBe(true)
  })
  it('drains private-build rejected checks and freezes all new ingress without blocking exit', async () => {
    const check = deferred()
    const f = fixture(UpdateSettings, { checkForUpdates: vi.fn(() => check.promise) })
    f.vm.checkForUpdates(); f.vm.checkForUpdates()
    let ready = false
    const preparation = f.vm.prepareExit('quit').then((r: any) => { ready = true; return r })
    f.vm.checkForUpdates(); f.vm.updateSetting('autoCheckUpdates', true); f.vm.openGitHubPage()
    await flushPromises()
    expect(ready).toBe(false)
    expect(f.api.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(f.api.openExternal).not.toHaveBeenCalled()
    expect(f.wrapper.emitted('update:settings')).toBeUndefined()
    check.resolve({ success: false, error: 'Private build updates disabled' })
    expect(await preparation).toEqual({ ok: true })
    expect(f.vm.updateStatus.error).toBe('Private build updates disabled')
    expect(f.vm.checkTimeout).toBeNull()
    f.vm.abortExit('quit')
    await f.vm.checkForUpdates()
    expect(f.api.checkForUpdates).toHaveBeenCalledTimes(2)
  })
  it('retains accepted check work across abort/retry and settles thrown native failures', async () => {
    const check = deferred()
    const f = fixture(UpdateSettings, { checkForUpdates: vi.fn(() => check.promise) })
    f.vm.checkForUpdates(); await flushPromises()
    const old = f.vm.prepareExit('old')
    f.vm.abortExit('old')
    expect(await old).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    let ready = false
    const retry = f.vm.prepareExit('retry').then((r: any) => { ready = true; return r })
    await flushPromises(); expect(ready).toBe(false)
    check.reject(new Error('IPC unavailable'))
    expect(await retry).toEqual({ ok: true })
    expect(f.vm.updateStatus.error).toBe('IPC unavailable')
    expect(f.vm.checkTimeout).toBeNull()
  })
  it('does not create a timer after accepted IPC completes while preparing', async () => {
    vi.useFakeTimers()
    const check = deferred()
    const f = fixture(UpdateSettings, { checkForUpdates: () => check.promise })
    f.vm.checkForUpdates(); await flushPromises()
    const prepared = f.vm.prepareExit('pending')
    check.resolve({ success: true })
    expect(await prepared).toEqual({ ok: true })
    expect(vi.getTimerCount()).toBe(0)
    f.vm.abortExit('pending')
    expect(f.vm.isCheckingUpdates).toBe(false)
    await f.vm.checkForUpdates()
    expect(vi.getTimerCount()).toBe(1)
  })
  it('suppresses late update IPC responses and captured callbacks after unmount', async () => {
    vi.useFakeTimers()
    const check = deferred()
    const f = fixture(UpdateSettings, { checkForUpdates: () => check.promise })
    const callback = f.events.listeners('Available')[0]
    f.vm.checkForUpdates(); await flushPromises()
    const preparation = f.vm.prepareExit('unmounted')
    const status = f.vm.updateStatus
    f.wrapper.unmount()
    expect(await preparation).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    check.resolve({ success: true }); await flushPromises()
    callback({}, { version: 'late' })
    expect(f.vm.updateStatus).toBe(status)
    expect(vi.getTimerCount()).toBe(0)
    expect(f.events.eventNames()).toEqual([])
  })
  it('allows clean Pet exit after optional native failure and missing capability', async () => {
    const f = fixture(PetSettings, { isPetWindowVisible: undefined, togglePetWindow: vi.fn().mockRejectedValue(new Error('native failure')) })
    await f.vm.onPetWindowToggle(true)
    expect(f.vm.petWindowVisible).toBe(false)
    expect(await f.vm.prepareExit('failed-toggle')).toEqual({ ok: true })
    f.vm.abortExit('failed-toggle')
    f.api.togglePetWindow = undefined
    await f.vm.onPetWindowToggle(true)
    expect(f.vm.petWindowVisible).toBe(false)
    expect(await f.vm.prepareExit('unavailable')).toEqual({ ok: true })
  })
  it('does not restart a timeout when a terminal event precedes the IPC reply', async () => {
    vi.useFakeTimers()
    const check = deferred()
    const f = fixture(UpdateSettings, { checkForUpdates: () => check.promise })
    f.vm.checkForUpdates(); await flushPromises()
    f.events.emit('NotAvailable', {}, { version: '1.0' })
    check.resolve({ success: true }); await flushPromises()
    expect(f.vm.updateStatus.notAvailable).toBe(true)
    expect(f.vm.checkTimeout).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
  it('owns timeout and disposes only its subscriptions on commit; other views remain live', async () => {
    vi.useFakeTimers()
    const f = fixture(UpdateSettings, { checkForUpdates: vi.fn().mockResolvedValue({ success: true }) })
    const other = vi.fn()
    f.events.on('NotAvailable', other)
    await f.vm.checkForUpdates()
    expect(vi.getTimerCount()).toBe(1)
    await f.vm.prepareExit('one')
    f.vm.abortExit('one')
    f.events.emit('NotAvailable', {}, {})
    expect(vi.getTimerCount()).toBe(0)
    await f.vm.checkForUpdates()
    await f.vm.prepareExit('two'); await f.vm.commitExit('two')
    expect(vi.getTimerCount()).toBe(0)
    expect(f.events.listenerCount('NotAvailable')).toBe(1)
    const previous = f.vm.updateStatus
    f.events.emit('NotAvailable', {}, { version: 'late' })
    expect(other).toHaveBeenCalledTimes(2)
    expect(f.vm.updateStatus).toBe(previous)
    expect(f.events.listenerCount('Checking')).toBe(0)
  })
  it('times out a supported check, then allows retry and clears timers on unmount', async () => {
    vi.useFakeTimers()
    const f = fixture(UpdateSettings, { checkForUpdates: vi.fn().mockResolvedValue({ success: true }) })
    await f.vm.checkForUpdates()
    await vi.advanceTimersByTimeAsync(30000)
    expect(f.vm.isCheckingUpdates).toBe(false)
    expect(f.vm.updateStatus.errorKey).toBe('timeout')
    expect(f.wrapper.text()).toContain(i18n.global.t('settings.updates.timeout'))
    await f.vm.checkForUpdates()
    f.wrapper.unmount()
    expect(vi.getTimerCount()).toBe(0)
    expect(f.events.eventNames()).toEqual([])
  })
  it('drains external opening and rejected IPC; unmount prevents late fallback windows', async () => {
    const opening = deferred()
    const f = fixture(UpdateSettings, { openExternal: () => opening.promise })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    f.vm.openGitHubPage(); await flushPromises()
    let ready = false
    const preparation = f.vm.prepareExit('open').then((r: any) => { ready = true; return r })
    await flushPromises(); expect(ready).toBe(false)
    f.wrapper.unmount()
    expect(await preparation).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    opening.reject(new Error('closed')); await flushPromises()
    expect(open).not.toHaveBeenCalled()
  })
})

describe('preload update subscriptions', () => {
  it('preserves callback arguments and returns isolated repeat-safe disposers for all four channels', () => {
    const source = readFileSync('electron/preload.js', 'utf8')
    for (const [suffix, channel] of [['Checking', 'checking'], ['Available', 'available'], ['NotAvailable', 'not-available'], ['Error', 'error']]) {
      const match = source.match(new RegExp(`onUpdate${suffix}: (\\(callback\\) => \\{[\\s\\S]*?\\n  \\}),`))
      expect(match).not.toBeNull()
      const emitter = new EventEmitter()
      const subscribe = runInNewContext('(' + match![1] + ')', { ipcRenderer: emitter })
      const legacy = vi.fn(), local = vi.fn()
      subscribe(legacy) // Existing App.vue callers ignore the new return value.
      const dispose = subscribe(local)
      const event = {}, payload = { version: '1' }
      emitter.emit('update-' + channel, event, payload)
      expect(local).toHaveBeenCalledWith(event, payload)
      dispose(); dispose()
      emitter.emit('update-' + channel, event, payload)
      expect(local).toHaveBeenCalledTimes(1)
      expect(legacy).toHaveBeenCalledTimes(2)
    }
  })
})


describe.each([
  { category: 'pet', component: PetSettings },
  { category: 'updates', component: UpdateSettings }
])('real SettingsView $category service integration', ({ category, component }) => {
  async function parentFixture() {
    vi.mocked(saveManager.loadSettings).mockResolvedValue({ autoCheckUpdates: false } as never)
    vi.mocked(saveManager.saveSettings).mockReset().mockResolvedValue(true)
    const events = new EventEmitter()
    const api: any = {
      isPetWindowVisible: vi.fn().mockResolvedValue({ visible: false }),
      togglePetWindow: vi.fn().mockResolvedValue({ success: true, visible: true }),
      checkForUpdates: vi.fn().mockResolvedValue({ success: false, error: 'Private build updates disabled' })
    }
    for (const name of ['Checking', 'Available', 'NotAvailable', 'Error']) {
      api['onUpdate' + name] = (callback: (...args: any[]) => void) => {
        events.on(name, callback)
        return () => events.removeListener(name, callback)
      }
    }
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }] })
    await router.push('/')
    const wrapper = mount(SettingsView, { global: { plugins: [router, FunUI, i18n] } })
    wrappers.push(wrapper)
    await flushPromises()
    const parent = wrapper.vm as any
    parent.selectCategory(category)
    await nextTick(); await flushPromises()
    const child = wrapper.findComponent(component).vm as any
    vi.mocked(saveManager.saveSettings).mockClear()
    return { wrapper, parent, child, api }
  }
  it('waits for accepted native completion before the sole parent final write, including abort/retry', async () => {
    const f = await parentFixture()
    const native = deferred()
    if (category === 'pet') {
      f.api.togglePetWindow.mockReturnValue(native.promise)
      f.child.onPetWindowToggle(true)
    } else {
      f.child.updateSetting('autoCheckUpdates', true)
      f.api.checkForUpdates.mockReturnValue(native.promise)
      f.child.checkForUpdates()
    }
    const old = f.parent.prepareExit('old-parent')
    await flushPromises()
    expect(saveManager.saveSettings).not.toHaveBeenCalled()
    expect(await f.parent.abortExit('old-parent')).toEqual({ ok: true })
    expect(await old).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    const retry = f.parent.prepareExit('new-parent')
    await flushPromises()
    expect(saveManager.saveSettings).not.toHaveBeenCalled()
    native.resolve(category === 'pet' ? { success: true, visible: true } : { success: false, error: 'Private build updates disabled' })
    expect(await retry).toEqual({ ok: true })
    expect(saveManager.saveSettings).toHaveBeenCalledTimes(1)
    if (category === 'pet') expect(f.child.petWindowVisible).toBe(true)
    else expect((vi.mocked(saveManager.saveSettings).mock.calls[0][0] as any).autoCheckUpdates).toBe(true)
    expect(await f.parent.commitExit('new-parent')).toEqual({ ok: true })
    expect(await f.child.prepareExit('ended-child')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
  })
  it('preserves failed parent final-save blocking and unlocks child for a successful retry', async () => {
    const f = await parentFixture()
    vi.mocked(saveManager.saveSettings).mockResolvedValueOnce(false)
    expect((await f.parent.prepareExit('failed-parent')).ok).toBe(false)
    expect(f.child.exitLocked).toBe(true)
    expect((await f.parent.commitExit('failed-parent')).ok).toBe(false)
    expect(await f.parent.abortExit('failed-parent')).toEqual({ ok: true })
    expect(f.child.exitLocked).toBe(false)
    if (category === 'pet') {
      await f.child.onPetWindowToggle(true)
      expect(f.api.togglePetWindow).toHaveBeenCalledTimes(1)
    } else {
      f.child.updateSetting('autoCheckUpdates', true)
      await f.child.checkForUpdates()
      expect(f.api.checkForUpdates).toHaveBeenCalledTimes(1)
    }
    expect(await f.parent.prepareExit('retry-parent')).toEqual({ ok: true })
    expect(saveManager.saveSettings).toHaveBeenCalledTimes(2)
    expect(await f.parent.commitExit('retry-parent')).toEqual({ ok: true })
  })
})
