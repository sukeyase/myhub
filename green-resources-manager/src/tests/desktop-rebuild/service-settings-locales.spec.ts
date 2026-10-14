import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { nextTick } from 'vue'
import { readFileSync } from 'node:fs'
import PetSettings from '../../components/settings/PetSettings.vue'
import UpdateSettings from '../../components/settings/UpdateSettings.vue'
import FunUI from '../../fun-ui'
import notify from '../../utils/NotificationService'
import en from '../../locales/en/settings.json'
import ja from '../../locales/ja/settings.json'
import zhCN from '../../locales/zh-CN/settings.json'
import zhTW from '../../locales/zh-TW/settings.json'
vi.mock('../../utils/NotificationService', () => ({ default: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
const messages = { en: { settings: en }, ja: { settings: ja }, 'zh-CN': { settings: zhCN }, 'zh-TW': { settings: zhTW } }
const wrappers: VueWrapper[] = []
const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
function fixture(component: any, locale = 'en') {
  const callbacks: Record<string, (...args: any[]) => void> = {}
  const api: any = {
    isPetWindowVisible: vi.fn().mockResolvedValue({ visible: false }),
    togglePetWindow: vi.fn().mockResolvedValue({ success: true, visible: true }),
    checkForUpdates: vi.fn().mockResolvedValue({ success: true }),
    openExternal: vi.fn()
  }
  for (const name of ['Checking', 'Available', 'NotAvailable', 'Error']) api['onUpdate' + name] = (callback: any) => { callbacks[name] = callback; return vi.fn() }
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
  const i18n = createI18n({ legacy: false, locale, fallbackLocale: false, messages })
  const wrapper = mount(component, { props: { settings: { autoCheckUpdates: false }, currentVersion: '0.7.5' }, global: { plugins: [i18n, FunUI] } })
  wrappers.push(wrapper)
  return { wrapper, vm: wrapper.vm as any, api, callbacks, i18n }
}
afterEach(() => {
  wrappers.splice(0).forEach(w => w.unmount())
  vi.useRealTimers(); vi.clearAllMocks()
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else Reflect.deleteProperty(window, 'electronAPI')
})
describe.each(Object.keys(messages))('service panel locale %s', locale => {
  it('renders real labelled pet controls, announces success and rolls back failures safely', async () => {
    const f = fixture(PetSettings, locale)
    await flushPromises()
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.pet.toggleTitle'))
    const input = f.wrapper.get('input')
    expect(f.wrapper.get('label').attributes('for')).toBe(input.attributes('id'))
    await f.vm.onPetWindowToggle(true)
    await nextTick()
    expect(f.wrapper.get('[role="status"]').text()).toBe(f.i18n.global.t('settings.pet.shown'))
    expect(notify.success).toHaveBeenCalledWith(f.i18n.global.t('settings.pet.shownTitle'), f.i18n.global.t('settings.pet.shown'))
    f.api.togglePetWindow.mockRejectedValueOnce(new Error('secret-bearing native detail'))
    await f.vm.onPetWindowToggle(false)
    await nextTick()
    expect(f.vm.petWindowVisible).toBe(true)
    expect(notify.error).toHaveBeenCalledWith(f.i18n.global.t('settings.pet.failedTitle'), f.i18n.global.t('settings.pet.failed'))
    expect(f.wrapper.text()).not.toContain('secret-bearing')
    f.api.togglePetWindow = undefined
    await f.vm.onPetWindowToggle(false); await nextTick()
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.pet.unavailable'))
    expect(f.wrapper.text()).not.toMatch(/settings\.pet\./)
  })
  it('localizes checking, current, manual download, unknown version, private build and coded errors', async () => {
    const f = fixture(UpdateSettings, locale)
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.versionTitle'))
    expect((f.wrapper.get('input').element as HTMLInputElement).checked).toBe(false)
    await f.vm.checkForUpdates(); await nextTick()
    expect(f.wrapper.get('[role="status"]').text()).toContain(f.i18n.global.t('settings.updates.checking'))
    f.callbacks.NotAvailable({}, {}); await nextTick()
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.current'))
    f.callbacks.Available({}, { version: '2.0-long-version' }); await nextTick()
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.available', { version: '2.0-long-version' }))
    expect(f.wrapper.find('.status-icon svg').exists()).toBe(true)
    f.callbacks.Error({}, { code: 'MANUAL_DOWNLOAD_REQUIRED' }); await nextTick()
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.unknownVersion'))
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.manualHint'))
    f.callbacks.Error({}, { message: '私人构建不支持自动更新。请手动管理版本。', code: 'DISABLED' }); await nextTick()
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.privateBuild'))
    expect(f.wrapper.text()).toContain('DISABLED')
    f.callbacks.Error({}, { message: 'Server detail', code: 'E1' }); await nextTick()
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.errorCode', { message: 'Server detail', code: 'E1' }))
    expect(f.wrapper.text()).not.toMatch(/settings\.updates\./)
    expect(f.api.openExternal).not.toHaveBeenCalled()
    f.api.checkForUpdates.mockResolvedValueOnce({ success: false })
    await f.vm.checkForUpdates(); await nextTick()
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.startFailed'))
    f.api.checkForUpdates.mockRejectedValueOnce({})
    await f.vm.checkForUpdates(); await nextTick()
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.unknownError'))
    f.api.checkForUpdates = undefined
    await f.vm.checkForUpdates(); await nextTick()
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.unavailable'))
    await f.vm.prepareExit('locale-exit'); await nextTick()
    expect(f.wrapper.get('fieldset').attributes('disabled')).toBeDefined()
    expect(f.wrapper.get('input').attributes('disabled')).toBeDefined()
    expect(f.wrapper.get('.btn-primary').attributes('disabled')).toBeDefined()
  })
})
it('switches languages on the same mounted panels without extra operations or settings writes', async () => {
  vi.useFakeTimers()
  const pet = fixture(PetSettings)
  await flushPromises(); await pet.vm.onPetWindowToggle(true)
  const update = fixture(UpdateSettings)
  await update.vm.checkForUpdates(); await vi.advanceTimersByTimeAsync(30000)
  const petInstance = pet.vm, updateInstance = update.vm
  for (const locale of Object.keys(messages)) {
    pet.i18n.global.locale.value = locale as any
    update.i18n.global.locale.value = locale as any
    await nextTick()
    expect(pet.wrapper.vm).toBe(petInstance)
    expect(update.wrapper.vm).toBe(updateInstance)
    expect(pet.wrapper.text()).toContain(pet.i18n.global.t('settings.pet.shown'))
    expect(update.wrapper.text()).toContain(update.i18n.global.t('settings.updates.timeout'))
    expect(pet.vm.petWindowVisible).toBe(true)
    expect((update.wrapper.get('input').element as HTMLInputElement).checked).toBe(false)
  }
  expect(pet.api.isPetWindowVisible).toHaveBeenCalledTimes(1)
  expect(pet.api.togglePetWindow).toHaveBeenCalledTimes(1)
  expect(update.api.checkForUpdates).toHaveBeenCalledTimes(1)
  expect(pet.wrapper.emitted('update:settings')).toBeUndefined()
  expect(update.wrapper.emitted('update:settings')).toBeUndefined()
})
it.each(['PetSettings', 'UpdateSettings'])('%s contracts token materials, narrow containers, focus and reduced motion', name => {
  const source = readFileSync(`src/components/settings/${name}.vue`, 'utf8')
  const style = source.split('<style scoped>')[1]
  expect(style).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  for (const contract of ['container-type: inline-size', '@container (max-width: 480px)', 'flex-wrap: wrap', 'overflow-wrap: anywhere', ':focus-visible', 'prefers-reduced-motion: reduce', '[data-theme="a"]', '[data-theme="b"]', '[data-theme="d"]', 'var(--color-primary)', 'height: 44px']) expect(style).toContain(contract)
  expect(source).toContain('aria-live="polite"')
  expect(source).toContain('decorative size="16"')
})
