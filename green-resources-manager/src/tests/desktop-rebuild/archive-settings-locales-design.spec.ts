import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'
import { readFileSync } from 'node:fs'
import ArchiveSettings from '../../components/settings/ArchiveSettings.vue'
import en from '../../locales/en'
import ja from '../../locales/ja'
import zhCN from '../../locales/zh-CN'
import zhTW from '../../locales/zh-TW'
import notify from '../../utils/NotificationService'

const messages = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
const wrappers: any[] = []
function fixture(locale = 'en', entries = ['synthetic-only']) {
  const native = {
    readArchivePasswords: vi.fn().mockResolvedValue({ success: true, passwords: entries, filePath: '/synthetic/passwords.txt' }),
    writeArchivePasswords: vi.fn().mockResolvedValue({ success: true }),
    openFolder: vi.fn().mockResolvedValue({ success: true }),
    openExternal: vi.fn().mockResolvedValue({ success: true }),
  }
  Object.defineProperty(window, 'electronAPI', { configurable: true, writable: true, value: native })
  vi.spyOn(notify, 'toast').mockImplementation(() => {})
  const i18n = createI18n({ legacy: false, locale, fallbackLocale: false, messages })
  const wrapper = mount(ArchiveSettings, { props: { settings: {} }, global: { plugins: [i18n] } })
  wrappers.push(wrapper)
  return { wrapper, vm: wrapper.vm as any, native, i18n }
}
afterEach(async () => {
  wrappers.splice(0).forEach(w => w.unmount())
  await flushPromises()
  vi.restoreAllMocks()
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else Reflect.deleteProperty(window, 'electronAPI')
})

describe('Archive real localized UI', () => {
  it.each([
    ['en', ['Saved 0 passwords', 'Saved 1 password', 'Saved 2 passwords']],
    ['ja', ['パスワードを 0 件保存しました', 'パスワードを 1 件保存しました', 'パスワードを 2 件保存しました']],
    ['zh-CN', ['已保存 0 个密码', '已保存 1 个密码', '已保存 2 个密码']],
    ['zh-TW', ['已儲存 0 個密碼', '已儲存 1 個密碼', '已儲存 2 個密碼']],
  ])('reports exact zero, one and multiple successful saves in %s without extra IO', async (locale, expected) => {
    const { vm, native, i18n } = fixture(locale as string, [])
    await flushPromises()
    for (let count = 0; count <= 2; count++) {
      if (count > 0) {
        vm.addPassword()
        vm.editPassword(count - 1, `synthetic-save-${count}`)
      }
      expect(await vm.savePasswords()).toEqual({ ok: true })
      expect(notify.toast).toHaveBeenLastCalledWith('success', i18n.global.t('common.success'), expected[count])
      expect(native.writeArchivePasswords).toHaveBeenCalledTimes(count + 1)
      expect(native.writeArchivePasswords).toHaveBeenLastCalledWith(
        Array.from({ length: count }, (_, index) => `synthetic-save-${index + 1}`),
      )
    }
    expect(native.readArchivePasswords).toHaveBeenCalledTimes(1)
    expect(native.openFolder).not.toHaveBeenCalled()
    expect(native.openExternal).not.toHaveBeenCalled()
    expect(notify.toast).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['en', ['0 passwords', '1 password', '2 passwords']],
    ['ja', ['パスワード 0 件', 'パスワード 1 件', 'パスワード 2 件']],
    ['zh-CN', ['共 0 个密码', '共 1 个密码', '共 2 个密码']],
    ['zh-TW', ['共 0 個密碼', '共 1 個密碼', '共 2 個密碼']],
  ])('renders exact zero, one and multiple counts live in %s', async (locale, expected) => {
    const { wrapper, vm, native, i18n } = fixture(locale as string, [])
    await flushPromises()
    const countElement = wrapper.get('.password-count').element
    for (let count = 0; count <= 2; count++) {
      expect(i18n.global.t('settings.archive.passwordCount', { count })).toBe(expected[count])
      expect(wrapper.get('.password-count').text()).toBe(expected[count])
      expect(wrapper.get('.password-count').element).toBe(countElement)
      if (count < 2) await wrapper.get('.btn-add').trigger('click')
    }
    await wrapper.findAll('.btn-remove')[1].trigger('click')
    expect(wrapper.get('.password-count').text()).toBe(expected[1])
    await wrapper.get('.btn-remove').trigger('click')
    expect(wrapper.get('.password-count').text()).toBe(expected[0])
    expect(vm.passwords).toEqual([])
    expect(native.readArchivePasswords).toHaveBeenCalledTimes(1)
    expect(native.writeArchivePasswords).not.toHaveBeenCalled()
  })

  it.each(Object.keys(messages))('renders %s labels, semantic actions and decorative currentColor icons', async locale => {
    const { wrapper, i18n } = fixture(locale)
    await flushPromises()
    expect(wrapper.get('h3').text()).toBe(i18n.global.t('settings.archive.title'))
    expect(wrapper.get('legend').text()).toBe(i18n.global.t('settings.archive.title'))
    expect(wrapper.get('.password-label').text()).toBe(i18n.global.t('settings.archive.passwordLabel', { index: 1 }))
    expect(wrapper.get('input').attributes('placeholder')).toBe(i18n.global.t('settings.archive.passwordPlaceholder'))
    expect(wrapper.get('.btn-remove').attributes('aria-label')).toBe(i18n.global.t('settings.archive.removePassword', { index: 1 }))
    expect(wrapper.get('.btn-save').text()).toBe(i18n.global.t('common.save'))
    expect(wrapper.text()).not.toContain('settings.archive.')
    if (locale === 'en') expect(wrapper.text()).not.toMatch(/[\u3400-\u9fff]/)
    const icons = wrapper.findAll('svg')
    expect(icons).toHaveLength(5)
    for (const icon of icons) {
      expect(icon.attributes('aria-hidden')).toBe('true')
      expect([icon.attributes('stroke'), icon.attributes('fill')]).toContain('currentColor')
    }
    expect(wrapper.findAll('button').every(b => b.attributes('type') === 'button')).toBe(true)
  })

  it('switches the mounted dirty editor across all locales without reading or writing', async () => {
    const { wrapper, vm, native, i18n } = fixture()
    await flushPromises()
    await wrapper.get('input').setValue('synthetic-dirty')
    const input = wrapper.get('input').element
    for (const locale of Object.keys(messages)) {
      i18n.global.locale.value = locale as any
      await nextTick()
      expect(wrapper.get('input').element).toBe(input)
      expect(wrapper.get('h3').text()).toBe(i18n.global.t('settings.archive.title'))
      expect(wrapper.get('.btn-remove').attributes('aria-label')).toBe(i18n.global.t('settings.archive.removePassword', { index: 1 }))
      expect(vm.passwords).toEqual(['synthetic-dirty'])
      expect(vm.hasChanges).toBe(true)
    }
    expect(native.readArchivePasswords).toHaveBeenCalledTimes(1)
    expect(native.writeArchivePasswords).not.toHaveBeenCalled()
  })

  it.each(Object.keys(messages))('uses %s feedback at completion without secret or exception content', async locale => {
    const { vm, native, i18n } = fixture(locale)
    await flushPromises()
    await vm.savePasswords()
    expect(notify.toast).toHaveBeenLastCalledWith('success', i18n.global.t('common.success'), i18n.global.t('settings.archive.saved', { count: 1 }))
    await vm.openPasswordFile()
    expect(notify.toast).toHaveBeenLastCalledWith('success', i18n.global.t('settings.archive.openedTitle'), i18n.global.t('settings.archive.fileOpened'))
    native.writeArchivePasswords.mockRejectedValueOnce(new Error('synthetic-secret-exception'))
    expect(await vm.savePasswords()).toEqual({ ok: false, code: 'ARCHIVE_WRITE_FAILED' })
    expect(notify.toast).toHaveBeenLastCalledWith('error', i18n.global.t('settings.archive.saveFailedTitle'), i18n.global.t('settings.archive.saveFailed'))
    const feedback = JSON.stringify(vi.mocked(notify.toast).mock.calls)
    expect(feedback).not.toContain('synthetic-only')
    expect(feedback).not.toContain('synthetic-secret-exception')
  })

  it('retains localized failed-reload state, labeled edits and exit locking', async () => {
    const { wrapper, vm, native, i18n } = fixture()
    await flushPromises()
    await wrapper.get('input').setValue('synthetic-retained')
    native.readArchivePasswords.mockRejectedValueOnce(new Error('synthetic-secret-exception'))
    await vm.loadPasswords(); await nextTick()
    expect(wrapper.get('.password-load-status').text()).toContain(i18n.global.t('settings.archive.reloadFailedPreserved'))
    expect(vm.passwords).toEqual(['synthetic-retained'])
    expect(await vm.prepareExit('localized-lock')).toEqual({ ok: true })
    await nextTick()
    expect(wrapper.get('fieldset').element.disabled).toBe(true)
    expect(await vm.commitExit('localized-lock')).toEqual({ ok: true })
  })

  it.each(Object.keys(messages))('localizes failed-read retry and in-flight save in %s', async locale => {
    const { wrapper, vm, native, i18n } = fixture(locale)
    // The mounted load is queued; replace its response before the microtask runs.
    let rejectRead!: (error: Error) => void
    native.readArchivePasswords.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectRead = reject }))
    await nextTick()
    expect(wrapper.text()).toContain(i18n.global.t('settings.archive.loading'))
    expect(wrapper.find('.empty-passwords').exists()).toBe(false)
    rejectRead(new Error('synthetic-read-secret'))
    await flushPromises()
    expect(wrapper.text()).toContain(i18n.global.t('settings.archive.loadFailed'))
    expect(wrapper.get('.btn-retry').text()).toBe(i18n.global.t('settings.archive.retry'))
    expect(wrapper.get('.btn-save').attributes('disabled')).toBeDefined()
    expect(notify.toast).toHaveBeenLastCalledWith('error', i18n.global.t('settings.archive.readFailedTitle'), i18n.global.t('settings.archive.readFailed'))
    await wrapper.get('.btn-retry').trigger('click'); await flushPromises()
    let finish!: (value: any) => void
    native.writeArchivePasswords.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const saved = vm.savePasswords()
    await flushPromises()
    expect(wrapper.get('.btn-save').text()).toBe(i18n.global.t('settings.archive.saving'))
    expect(wrapper.get('.btn-save').attributes('aria-busy')).toBe('true')
    expect(wrapper.get('.btn-save').attributes('disabled')).toBeDefined()
    finish({ success: true }); await saved; await nextTick()
    expect(wrapper.get('.btn-save').attributes('aria-busy')).toBe('false')
    expect(JSON.stringify(vi.mocked(notify.toast).mock.calls)).not.toContain('synthetic-read-secret')
  })

  it.each(Object.keys(messages))('distinguishes a loaded empty list in %s', async locale => {
    const { wrapper, i18n } = fixture(locale, [])
    await flushPromises()
    expect(wrapper.get('.empty-passwords').text()).toBe(i18n.global.t('settings.archive.empty'))
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.get('.btn-add').attributes('disabled')).toBeUndefined()
  })
})

describe('Archive scoped style contracts (native rendering verified separately)', () => {
  const source = readFileSync('src/components/settings/ArchiveSettings.vue', 'utf8')
  it('uses shared card tokens, preserves A translucency, bounded scrolling and narrow layout', () => {
    expect(source).toContain('border-radius: var(--radius-xl); background: var(--bg-card); box-shadow: var(--shadow-xs)')
    expect(source).toContain('color-mix(in srgb, var(--bg-card) 84%, transparent)')
    expect(source).toContain('container: archive-settings / inline-size')
    expect(source).toContain('@container archive-settings (max-width: 420px)')
    expect(source).toContain('max-height: min(26rem, 50vh)')
    expect(source).toContain('grid-template-columns: minmax(0, 1fr)')
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b/i)
    expect(source).not.toContain('var(--accent-color)')
  })
  it('preserves focus, reduced motion, 44px targets and semantic action colors', () => {
    const buttonSource = readFileSync('src/components/common/AppButton.vue', 'utf8')
    expect(source).toContain('.password-input:focus-visible')
    expect(source).toContain('min-height: 44px')
    expect(source).toContain('type="primary" icon="save" :loading="isSaving"')
    expect(source).toContain('type="danger" variant="ghost" icon="trash"')
    expect(buttonSource).toContain(':focus-visible')
    expect(buttonSource).toContain('@media (prefers-reduced-motion: reduce)')
    expect(buttonSource).toContain('44px')
    expect(buttonSource).toContain('var(--action-primary-fg)')
  })
})
