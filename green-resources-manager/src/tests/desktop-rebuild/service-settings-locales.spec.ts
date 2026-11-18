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
  const settings = { autoCheckUpdates: false }
  const api: any = {
    isPetWindowVisible: vi.fn().mockResolvedValue({ visible: false }),
    togglePetWindow: vi.fn().mockResolvedValue({ success: true, visible: true }),
    checkForUpdates: vi.fn().mockResolvedValue({ success: true }),
    openExternal: vi.fn()
  }
  for (const name of ['Checking', 'Available', 'NotAvailable', 'Error']) api['onUpdate' + name] = vi.fn(() => vi.fn())
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
  const i18n = createI18n({ legacy: false, locale, fallbackLocale: false, messages })
  const wrapper = mount(component, { props: { settings, currentVersion: '0.7.5' }, global: { plugins: [i18n, FunUI] } })
  wrappers.push(wrapper)
  return { wrapper, vm: wrapper.vm as any, api, i18n, settings }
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
  it('localizes the read-only version information without touching legacy update settings', async () => {
    const f = fixture(UpdateSettings, locale)
    expect(f.wrapper.get('h3').text()).toBe(f.i18n.global.t('settings.updates.title'))
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.description'))
    expect(f.wrapper.get('.setting-title').text()).toBe(f.i18n.global.t('settings.updates.versionTitle'))
    expect(f.wrapper.text()).toContain(f.i18n.global.t('settings.updates.versionDescription'))
    expect(f.wrapper.get('.version-value').text()).toBe('0.7.5')
    expect(f.wrapper.text()).not.toMatch(/settings\.updates\./)
    expect(f.wrapper.find('button, a, input').exists()).toBe(false)
    expect(f.api.checkForUpdates).not.toHaveBeenCalled()
    expect(f.api.openExternal).not.toHaveBeenCalled()
    for (const name of ['Checking', 'Available', 'NotAvailable', 'Error']) {
      expect(f.api['onUpdate' + name]).not.toHaveBeenCalled()
    }
    expect(f.wrapper.emitted('update:settings')).toBeUndefined()
    expect(f.settings.autoCheckUpdates).toBe(false)
    expect(await f.vm.prepareExit('locale-exit')).toEqual({ ok: true })
    expect(f.vm.exitLocked).toBe(true)
    expect(f.vm.abortExit('locale-exit')).toEqual({ ok: true })
  })
})
it('switches languages on the same mounted panels without extra operations or settings writes', async () => {
  const pet = fixture(PetSettings)
  await flushPromises(); await pet.vm.onPetWindowToggle(true)
  const update = fixture(UpdateSettings)
  const petInstance = pet.vm, updateInstance = update.vm
  for (const locale of Object.keys(messages)) {
    pet.i18n.global.locale.value = locale as any
    update.i18n.global.locale.value = locale as any
    await nextTick()
    expect(pet.wrapper.vm).toBe(petInstance)
    expect(update.wrapper.vm).toBe(updateInstance)
    expect(pet.wrapper.text()).toContain(pet.i18n.global.t('settings.pet.shown'))
    expect(update.wrapper.text()).toContain(update.i18n.global.t('settings.updates.title'))
    expect(update.wrapper.text()).toContain('0.7.5')
    expect(pet.vm.petWindowVisible).toBe(true)
  }
  expect(pet.api.isPetWindowVisible).toHaveBeenCalledTimes(1)
  expect(pet.api.togglePetWindow).toHaveBeenCalledTimes(1)
  expect(update.api.checkForUpdates).not.toHaveBeenCalled()
  expect(update.api.openExternal).not.toHaveBeenCalled()
  expect(pet.wrapper.emitted('update:settings')).toBeUndefined()
  expect(update.wrapper.emitted('update:settings')).toBeUndefined()
})
it('PetSettings contracts token materials, narrow containers, focus and reduced motion', () => {
  const name = 'PetSettings'
  const source = readFileSync(`src/components/settings/${name}.vue`, 'utf8')
  const style = source.split('<style scoped>')[1]
  expect(style).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  for (const contract of ['container-type: inline-size', '@container (max-width: 480px)', 'flex-wrap: wrap', 'overflow-wrap: anywhere', ':focus-visible', 'prefers-reduced-motion: reduce', '[data-theme="a"]', '[data-theme="b"]', '[data-theme="d"]', 'var(--color-primary)', 'height: 44px']) expect(style).toContain(contract)
  expect(source).toContain('aria-live="polite"')
  expect(source).toContain('decorative size="16"')
})
