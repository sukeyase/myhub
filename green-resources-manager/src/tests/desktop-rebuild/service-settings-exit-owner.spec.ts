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

vi.mock('../../utils/NotificationService', () => ({ default: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), autoSaveSettings: vi.fn() } }))
vi.mock('../../utils/SaveManager', () => ({ default: { saveSettingsDiff: vi.fn(), loadSettingsResult: vi.fn(), setDataDirectory: vi.fn() } }))
const wrappers: VueWrapper[] = []
const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
function deferred() {
  let resolve!: (value: any) => void
  let reject!: (reason: any) => void
  const promise = new Promise<any>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function fixture(component: any, overrides: any = {}) {
  const api: any = {
    isPetWindowVisible: vi.fn().mockResolvedValue({ visible: false }),
    togglePetWindow: vi.fn().mockResolvedValue({ success: true, visible: true }),
    ...overrides
  }
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
  const wrapper = mount(component, { props: { settings: {} }, global: { plugins: [i18n], stubs: { SettingToggle: true, AppIcon: true } } })
  wrappers.push(wrapper)
  return { wrapper, vm: wrapper.vm as any, api }
}
afterEach(async () => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  await flushPromises()
  vi.useRealTimers()
  vi.restoreAllMocks()
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else Reflect.deleteProperty(window, 'electronAPI')
})

describe('Pet native service exit owner', () => {
  it('validates lifecycle, coalesces, aborts and commits', async () => {
    const { vm } = fixture(PetSettings)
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


describe('real SettingsView Pet service integration', () => {
  async function parentFixture() {
    vi.mocked(saveManager.loadSettingsResult).mockResolvedValue({ ok: true, source: 'stored', settings: { autoCheckUpdates: false } })
    vi.mocked(saveManager.saveSettingsDiff).mockReset().mockResolvedValue(true)
    const api: any = {
      isPetWindowVisible: vi.fn().mockResolvedValue({ visible: false }),
      togglePetWindow: vi.fn().mockResolvedValue({ success: true, visible: true })
    }
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }] })
    await router.push('/')
    const wrapper = mount(SettingsView, { global: { plugins: [router, FunUI, i18n] } })
    wrappers.push(wrapper)
    await flushPromises()
    const parent = wrapper.vm as any
    parent.selectCategory('pet')
    await nextTick(); await flushPromises()
    const child = wrapper.findComponent(PetSettings).vm as any
    vi.mocked(saveManager.saveSettingsDiff).mockClear()
    return { parent, child, api }
  }
  it('waits for accepted native completion before the unchanged parent can exit, including abort/retry', async () => {
    const f = await parentFixture()
    const native = deferred()
    f.api.togglePetWindow.mockReturnValue(native.promise)
    f.child.onPetWindowToggle(true)
    const old = f.parent.prepareExit('old-parent')
    await flushPromises()
    expect(saveManager.saveSettingsDiff).not.toHaveBeenCalled()
    expect(await f.parent.abortExit('old-parent')).toEqual({ ok: true })
    expect(await old).toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    const retry = f.parent.prepareExit('new-parent')
    await flushPromises()
    expect(saveManager.saveSettingsDiff).not.toHaveBeenCalled()
    native.resolve({ success: true, visible: true })
    expect(await retry).toEqual({ ok: true })
    expect(saveManager.saveSettingsDiff).not.toHaveBeenCalled()
    expect(f.child.petWindowVisible).toBe(true)
    expect(await f.parent.commitExit('new-parent')).toEqual({ ok: true })
    expect(await f.child.prepareExit('ended-child')).toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
  })
  it('preserves failed parent final-save blocking and unlocks child for a successful retry', async () => {
    const f = await parentFixture()
    f.parent.settings.autoCheckUpdates = true
    vi.mocked(saveManager.saveSettingsDiff).mockResolvedValueOnce(false)
    expect((await f.parent.prepareExit('failed-parent')).ok).toBe(false)
    expect(f.child.exitLocked).toBe(true)
    expect((await f.parent.commitExit('failed-parent')).ok).toBe(false)
    expect(await f.parent.abortExit('failed-parent')).toEqual({ ok: true })
    expect(f.child.exitLocked).toBe(false)
    await f.child.onPetWindowToggle(true)
    expect(f.api.togglePetWindow).toHaveBeenCalledTimes(1)
    expect(await f.parent.prepareExit('retry-parent')).toEqual({ ok: true })
    expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(2)
    expect(saveManager.saveSettingsDiff).toHaveBeenLastCalledWith(
      expect.objectContaining({ autoCheckUpdates: true }),
      expect.objectContaining({ autoCheckUpdates: false }),
    )
    expect(await f.parent.commitExit('retry-parent')).toEqual({ ok: true })
  })
})
