import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import SettingsView from '../../pages/SettingsView.vue'
import FunUI from '../../fun-ui'
import i18n from '../../locales'
import ImageSettings from '../../components/settings/ImageSettings.vue'
import NovelSettings from '../../components/settings/NovelSettings.vue'
import SettingSelect from '../../components/settings/SettingSelect.vue'
import FunSlider from '../../fun-ui/basic/Slider/FunSlider.vue'
import FunSwitch from '../../fun-ui/basic/Switch/FunSwitch.vue'
import saveManager from '../../utils/SaveManager'
import notify from '../../utils/NotificationService'
import alertService from '../../utils/AlertService'

vi.mock('../../utils/SaveManager', () => ({ default: {
  saveSettings: vi.fn(),
  saveSettingsDiff: vi.fn(),
  loadSettings: vi.fn(),
  loadSettingsResult: vi.fn(),
  setDataDirectory: vi.fn(),
} }))
vi.mock('../../utils/NotificationService', () => ({ default: { success: vi.fn(), error: vi.fn(), autoSaveSettings: vi.fn(), warning: vi.fn(), info: vi.fn() } }))
vi.mock('../../utils/AlertService', () => ({ default: { error: vi.fn() } }))
type Result = { ok: boolean; code?: string }
type Owner = {
  prepareExit(id: string): Promise<Result>
  commitExit(id: string): Promise<Result>
  abortExit(id: string): Result
  updateSetting(key: string, value: unknown): void
  testImageSettings?(): Promise<boolean>
  testNovelSettings?(): Promise<boolean>
}
const wrappers: VueWrapper[] = []
const global = { plugins: [i18n], components: { 'fun-slider': FunSlider, 'fun-switch': FunSwitch } }
function settingsFixture() {
  return {
    image: { jpegQuality: 80, thumbnailSize: 200, cacheSize: 50, enableThumbnails: true,
      preloadCount: 3, hardwareAcceleration: true, renderQuality: 'high', detailPageSize: 20 },
    novelDefaultOpenMode: 'internal', novelFontSize: 16, novelLineHeight: 1.5,
    novelFontFamily: 'Arial, sans-serif', novelBackgroundColor: '#ffffff', novelTextColor: '#111111',
    novelWordsPerPage: 1000, novelShowProgress: true
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(saveManager.loadSettings).mockResolvedValue({ image: {} } as never)
  vi.mocked(saveManager.loadSettingsResult).mockResolvedValue({
    ok: true, source: 'stored', settings: { image: {} },
  } as never)
  vi.mocked(saveManager.saveSettings).mockResolvedValue(true)
  vi.mocked(saveManager.saveSettingsDiff).mockResolvedValue(true)
  vi.mocked(alertService.error).mockResolvedValue(undefined as never)
  vi.stubGlobal('alert', vi.fn())
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe.each([
  { name: 'Images', component: ImageSettings, command: 'testImageSettings' as const },
  { name: 'Novels', component: NovelSettings, command: 'testNovelSettings' as const }
])('$name accepted settings save exit owner', ({ component, command }) => {
  function fixture(saveSettings: (() => Promise<boolean>) | undefined = vi.fn().mockResolvedValue(true)) {
    const settings = settingsFixture()
    const wrapper = mount(component, { props: { settings, saveSettings }, global })
    wrappers.push(wrapper)
    const owner = wrapper.vm as unknown as Owner
    return { wrapper, owner, saveSettings, run: () => owner[command]!() }
  }

  it('drains the acknowledged save, locks every UI and method ingress, and commits idempotently', async () => {
    const save = deferred<boolean>()
    const f = fixture(vi.fn().mockReturnValue(save.promise))
    const accepted = f.run()
    const preparation = f.owner.prepareExit('one')
    expect(f.owner.prepareExit('one')).toBe(preparation)
    await expect(f.owner.commitExit('one')).resolves.toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
    let ready = false
    void preparation.then(() => { ready = true })
    await flushPromises()
    expect(ready).toBe(false)
    expect(f.wrapper.get('fieldset').attributes()).toHaveProperty('disabled')
    // Dispatch even synthetic events to exercise guards beyond native fieldset disabling.
    for (const control of f.wrapper.findAll('input, select')) {
      control.element.dispatchEvent(new Event('input', { bubbles: true }))
      control.element.dispatchEvent(new Event('change', { bubbles: true }))
    }
    f.owner.updateSetting('novelFontSize', 22)
    await f.run()
    expect(f.wrapper.emitted('update:settings')).toBeUndefined()
    expect(f.saveSettings).toHaveBeenCalledTimes(1)
    save.resolve(true)
    await flushPromises()
    expect(saveManager.loadSettings).not.toHaveBeenCalled()
    await expect(accepted).resolves.toBe(true)
    await expect(preparation).resolves.toEqual({ ok: true })
    await expect(f.owner.commitExit('one')).resolves.toEqual({ ok: true })
    await expect(f.owner.commitExit('one')).resolves.toEqual({ ok: true })
    await expect(f.owner.prepareExit('later')).resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    await f.run()
    expect(f.saveSettings).toHaveBeenCalledTimes(1)
  })

  it.each([1, 'true', { success: true }, undefined])('requires exact Boolean true ACK, rejecting %j', async ack => {
    const f = fixture(vi.fn().mockResolvedValue(ack))
    await expect(f.run()).resolves.toBe(false)
    expect(notify.success).not.toHaveBeenCalled()
    expect(saveManager.loadSettings).not.toHaveBeenCalled()
    await expect(f.owner.prepareExit('bad-ack')).resolves.toEqual({ ok: false, code: 'SETTINGS_TEST_FAILED' })
  })

  it('finishes a confirmed save without a diagnostic reread', async () => {
    vi.mocked(saveManager.loadSettings).mockRejectedValue(new Error('irrelevant diagnostic read'))
    const f = fixture()
    await expect(f.run()).resolves.toBe(true)
    expect(saveManager.loadSettings).not.toHaveBeenCalled()
    expect(saveManager.saveSettings).not.toHaveBeenCalled()
  })

  it('rejects invalid, busy, stale and unprepared attempts, and unlocks after abort', async () => {
    const f = fixture()
    for (const id of ['', ' ', ' padded ', 'x'.repeat(129)]) {
      await expect(f.owner.prepareExit(id)).resolves.toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      await expect(f.owner.commitExit(id)).resolves.toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
      expect(f.owner.abortExit(id)).toEqual({ ok: false, code: 'INVALID_EXIT_ATTEMPT' })
    }
    await expect(f.owner.commitExit('none')).resolves.toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
    expect(f.owner.abortExit('none')).toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
    await f.owner.prepareExit('one')
    await expect(f.owner.prepareExit('two')).resolves.toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    expect(f.owner.abortExit('two')).toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    expect(f.owner.abortExit('one')).toEqual({ ok: true })
    await nextTick()
    expect(f.wrapper.get('fieldset').attributes()).not.toHaveProperty('disabled')
    f.owner.updateSetting('novelFontSize', 22)
    expect(f.wrapper.emitted('update:settings')).toEqual([[{ key: 'novelFontSize', value: 22 }]])
    await expect(f.owner.prepareExit('one')).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    await expect(f.owner.prepareExit('two')).resolves.toEqual({ ok: true })
  })

  it.each(['false', 'save-reject', 'invalid-ack'])('retains %s failure until a successful retry after abort', async failure => {
    const save = vi.fn().mockResolvedValue(true)
    if (failure === 'false') save.mockResolvedValueOnce(false)
    if (failure === 'save-reject') save.mockRejectedValueOnce(new Error('save failed'))
    if (failure === 'invalid-ack') save.mockResolvedValueOnce({ success: true })
    const f = fixture(save)
    await expect(f.run()).resolves.toBe(false)
    await expect(f.owner.prepareExit('failed')).resolves.toEqual({ ok: false, code: 'SETTINGS_TEST_FAILED' })
    await expect(f.owner.commitExit('failed')).resolves.toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
    expect(f.owner.abortExit('failed')).toEqual({ ok: true })
    await expect(f.owner.prepareExit('still-failed')).resolves.toEqual({ ok: false, code: 'SETTINGS_TEST_FAILED' })
    f.owner.abortExit('still-failed')
    await expect(f.run()).resolves.toBe(true)
    await expect(f.owner.prepareExit('retry')).resolves.toEqual({ ok: true })
  })

  it('keeps concurrent accepted work owned across an early abort and retry', async () => {
    const first = deferred<boolean>()
    const second = deferred<boolean>()
    const save = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const f = fixture(save)
    const command1 = f.run()
    const command2 = f.run()
    const cancelled = f.owner.prepareExit('old')
    f.owner.abortExit('old')
    await expect(cancelled).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    const retry = f.owner.prepareExit('new')
    let ready = false
    void retry.then(() => { ready = true })
    first.resolve(true)
    await flushPromises()
    expect(ready).toBe(false)
    second.resolve(true)
    await Promise.all([command1, command2])
    await expect(retry).resolves.toEqual({ ok: true })
    expect(saveManager.loadSettings).not.toHaveBeenCalled()
  })

  it('does not let an overlapping success hide an accepted failure', async () => {
    const first = deferred<boolean>()
    const second = deferred<boolean>()
    const f = fixture(vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise))
    const command1 = f.run()
    const command2 = f.run()
    first.resolve(false)
    await command1
    second.resolve(true)
    await command2
    await expect(f.owner.prepareExit('failed')).resolves.toEqual({ ok: false, code: 'SETTINGS_TEST_FAILED' })
  })

  it('settles preparation on unmount but finishes accepted persistence without late feedback', async () => {
    const save = deferred<boolean>()
    const f = fixture(vi.fn().mockReturnValue(save.promise))
    const accepted = f.run()
    const preparation = f.owner.prepareExit('unmount')
    f.wrapper.unmount()
    await expect(preparation).resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    save.resolve(true)
    await expect(accepted).resolves.toBe(true)
    expect(saveManager.loadSettings).not.toHaveBeenCalled()
    expect(notify.success).not.toHaveBeenCalled()
    expect(alertService.error).not.toHaveBeenCalled()
    await expect(f.owner.prepareExit('later')).resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    await f.run()
    expect(f.saveSettings).toHaveBeenCalledTimes(1)
  })

  it('suppresses late failure feedback after unmount', async () => {
    const save = deferred<boolean>()
    const f = fixture(vi.fn().mockReturnValue(save.promise))
    const accepted = f.run()
    f.wrapper.unmount()
    save.reject(new Error('late failure'))
    await expect(accepted).resolves.toBe(false)
    expect(alertService.error).not.toHaveBeenCalled()
    expect(window.alert).not.toHaveBeenCalled()
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('requires the parent writer and never creates a second persistence owner', async () => {
    const f = fixture()
    await f.wrapper.setProps({ saveSettings: undefined })
    expect(f.wrapper.get('button[class$="__test-button"]').attributes()).toHaveProperty('disabled')
    await expect(f.run()).resolves.toBe(false)
    expect(saveManager.saveSettings).not.toHaveBeenCalled()
    expect(saveManager.loadSettings).not.toHaveBeenCalled()
    await expect(f.owner.prepareExit('missing-writer')).resolves.toEqual({ ok: false, code: 'SETTINGS_TEST_FAILED' })
  })
})

describe('Novel reader color-mode settings integration', () => {
  async function mountNovelSettingsPage(settings: Record<string, unknown>) {
    vi.stubGlobal('electronAPI', {})
    vi.mocked(saveManager.loadSettings).mockResolvedValue(settings as never)
    vi.mocked(saveManager.loadSettingsResult).mockResolvedValue({
      ok: true, source: 'stored', settings,
    } as never)
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }] })
    await router.push('/')
    const wrapper = mount(SettingsView, { global: { plugins: [router, FunUI, i18n] } })
    wrappers.push(wrapper)
    await flushPromises()
    const owner = wrapper.vm as any
    owner.selectCategory('novels')
    await nextTick()
    const childWrapper = wrapper.findComponent(NovelSettings)
    return { wrapper, owner, childWrapper, child: childWrapper.vm as any }
  }

  function findReaderColorModeControl(child: VueWrapper) {
    const controls = child.findAllComponents(SettingSelect)
    if ((globalThis as any).process?.env?.GRM_READER_THEME_R3_DIAGNOSTIC === '1') {
      const locale = (i18n.global as any).locale
      console.info('[GRM_READER_THEME_R3_SETTING_SELECTS] ' + JSON.stringify({
        locale: String(locale?.value ?? locale),
        controls: controls.map(control => ({
          title: control.props('title'),
          options: (control.props('options') as Array<{ value: unknown; label: string }>).map(option => ({
            value: option.value,
            label: option.label,
          })),
        })),
      }))
    }
    return controls.find(control => {
      const options = control.props('options') as Array<{ value: unknown; label: string }>
      return options.some(option => option.value === 'theme') && options.some(option => option.value === 'custom')
    })
  }

  it('preserves ambiguous legacy colors on unrelated saves and enters custom in the same color update', async () => {
    const { owner, child, childWrapper } = await mountNovelSettingsPage({ novel: {
      listPageSize: 20,
      readerSettings: {
        fontSize: 16,
        lineHeight: 1.6,
        fontFamily: 'Arial, sans-serif',
        backgroundColor: '#ffffff',
        textColor: '#333333',
        retainedReaderField: 'keep-me',
      },
    } })

    expect(child.readerColorMode).toBe('custom')
    expect(child.showLegacyColorNotice).toBe(true)
    expect(findReaderColorModeControl(childWrapper)?.props('options')).toEqual([
      { value: 'theme', label: i18n.global.t('settings.novels.colorModeTheme') },
      { value: 'custom', label: i18n.global.t('settings.novels.colorModeCustom') },
    ])

    child.updateSetting('novelFontSize', 20)
    expect(owner.settings.novelReaderColorMode).toBeUndefined()
    const unrelatedSnapshot = owner.buildCleanSettingsSnapshot()
    expect(unrelatedSnapshot.novel.readerSettings).not.toHaveProperty('colorMode')
    expect(unrelatedSnapshot.novel.readerSettings.retainedReaderField).toBe('keep-me')

    child.updateSetting('novelBackgroundColor', '#9a7856')
    expect(owner.settings.novelReaderColorMode).toBe('custom')
    const colorSnapshot = owner.buildCleanSettingsSnapshot()
    expect(colorSnapshot.novel.readerSettings).toMatchObject({
      colorMode: 'custom',
      backgroundColor: '#9a7856',
      textColor: '#333333',
      retainedReaderField: 'keep-me',
    })
    expect(colorSnapshot).not.toHaveProperty('novelReaderColorMode')
  })

  it('saves an explicit theme selection with its backup colors and reloads the same mode', async () => {
    const initial = { novel: {
      listPageSize: 20,
      readerSettings: {
        fontSize: 18,
        lineHeight: 1.8,
        fontFamily: 'Arial, sans-serif',
        backgroundColor: '#fffdf9',
        textColor: '#2b3c58',
        retainedReaderField: { bookmark: 4 },
      },
    } }
    const first = await mountNovelSettingsPage(initial)
    const control = findReaderColorModeControl(first.childWrapper)
    expect(control).toBeTruthy()
    control!.vm.$emit('update:modelValue', 'theme')
    await nextTick()
    expect(first.owner.settings.novelReaderColorMode).toBe('theme')

    vi.mocked(saveManager.saveSettingsDiff).mockClear()
    expect(await first.owner.autoSave()).toBe(true)
    const saveCalls = vi.mocked(saveManager.saveSettingsDiff).mock.calls
    const saved = saveCalls[saveCalls.length - 1]?.[0] as any
    expect(saved.novel.readerSettings).toMatchObject({
      colorMode: 'theme',
      backgroundColor: '#fffdf9',
      textColor: '#2b3c58',
      retainedReaderField: { bookmark: 4 },
    })
    expect(saved).not.toHaveProperty('novelReaderColorMode')

    const firstIndex = wrappers.findIndex(wrapper => wrapper === first.wrapper)
    if (firstIndex >= 0) wrappers.splice(firstIndex, 1)
    first.wrapper.unmount()
    const second = await mountNovelSettingsPage(saved)
    expect(second.child.readerColorMode).toBe('theme')
    expect(second.child.showLegacyColorNotice).toBe(false)
  })

  it('keeps explicitly custom white and black colors as custom without a legacy prompt', async () => {
    const { owner, child } = await mountNovelSettingsPage({ novel: {
      listPageSize: 20,
      readerSettings: { colorMode: 'custom', backgroundColor: '#ffffff', textColor: '#333333' },
    } })

    expect(child.readerColorMode).toBe('custom')
    expect(child.showLegacyColorNotice).toBe(false)
    expect(owner.buildCleanSettingsSnapshot().novel.readerSettings).toMatchObject({
      colorMode: 'custom', backgroundColor: '#ffffff', textColor: '#333333',
    })
  })

  it('preserves an unknown mode and its missing color fields on an unrelated snapshot', async () => {
    const { owner, child } = await mountNovelSettingsPage({ novel: {
      listPageSize: 20,
      readerSettings: { colorMode: 'future-mode', retainedReaderField: 'keep-me' },
    } })

    expect(owner.settings.novelReaderColorMode).toBeUndefined()
    const snapshot = owner.buildCleanSettingsSnapshot()
    expect(snapshot.novel.readerSettings).toMatchObject({
      colorMode: 'future-mode',
      retainedReaderField: 'keep-me',
    })
    expect(snapshot.novel.readerSettings).not.toHaveProperty('backgroundColor')
    expect(snapshot.novel.readerSettings).not.toHaveProperty('textColor')
    expect(child.readerColorMode).toBe('theme')
    expect(child.showLegacyColorNotice).toBe(false)
  })
})

it('Images preparation waits for accepted asynchronous error feedback to finish', async () => {
  const feedback = deferred<any>()
  vi.mocked(alertService.error).mockReturnValue(feedback.promise)
  const wrapper = mount(ImageSettings, { props: { settings: settingsFixture(), saveSettings: vi.fn().mockResolvedValue(false) }, global })
  wrappers.push(wrapper)
  const owner = wrapper.vm as unknown as Owner
  const command = owner.testImageSettings!()
  const preparation = owner.prepareExit('feedback')
  let settled = false
  void preparation.then(() => { settled = true })
  await flushPromises()
  expect(settled).toBe(false)
  feedback.resolve(undefined)
  await command
  await expect(preparation).resolves.toEqual({ ok: false, code: 'SETTINGS_TEST_FAILED' })
})

describe.each([
  { category: 'images', component: ImageSettings, command: 'testImageSettings' },
  { category: 'novels', component: NovelSettings, command: 'testNovelSettings' }
])('real SettingsView $category integration', ({ category, component, command }) => {
  async function fixture() {
    vi.stubGlobal('electronAPI', {})
    vi.mocked(saveManager.loadSettings).mockResolvedValue(settingsFixture() as never)
    vi.mocked(saveManager.loadSettingsResult).mockResolvedValue({
      ok: true, source: 'stored', settings: settingsFixture(),
    } as never)
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { template: '<div />' } }] })
    await router.push('/')
    const wrapper = mount(SettingsView, { global: { plugins: [router, FunUI, i18n] } })
    wrappers.push(wrapper)
    await flushPromises()
    const owner = wrapper.vm as any
    owner.selectCategory(category)
    await nextTick()
    const child = wrapper.findComponent(component).vm as any
    vi.mocked(saveManager.saveSettingsDiff).mockClear()
    return { wrapper, owner, child }
  }

  it('saves the parent final snapshot only after the accepted child save ACK', async () => {
    const f = await fixture()
    f.owner.handleSettingUpdate({ key: 'customAppTitle', value: 'Queued parent edit' })
    if (f.owner.autoSaveTimer) clearTimeout(f.owner.autoSaveTimer)
    f.owner.autoSaveTimer = null
    const save = deferred<boolean>()
    vi.mocked(saveManager.saveSettingsDiff).mockReturnValueOnce(save.promise)
    const accepted = f.child[command]()
    const preparation = f.owner.prepareExit('parent')
    await flushPromises()
    expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(1)
    save.resolve(true)
    await accepted
    await expect(preparation).resolves.toEqual({ ok: true })
    expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(1)
    const snapshot = vi.mocked(saveManager.saveSettingsDiff).mock.calls[0][0] as any
    expect(snapshot.customAppTitle).toBe('Queued parent edit')
    expect(snapshot.image.jpegQuality).toBe(80)
    expect(snapshot.novel.readerSettings.fontSize).toBe(16)
    await expect(f.owner.commitExit('parent')).resolves.toEqual({ ok: true })
  })

  it('keeps controls recoverable after parent final-save failure and retries without duplicate child writes', async () => {
    const f = await fixture()
    f.owner.handleSettingUpdate({ key: 'customAppTitle', value: 'Retry parent edit' })
    if (f.owner.autoSaveTimer) clearTimeout(f.owner.autoSaveTimer)
    f.owner.autoSaveTimer = null
    vi.mocked(saveManager.saveSettingsDiff).mockResolvedValueOnce(false)
    expect((await f.owner.prepareExit('failed')).ok).toBe(false)
    expect(await f.owner.abortExit('failed')).toEqual({ ok: true })
    await nextTick()
    expect(f.wrapper.findComponent(component).get('fieldset').attributes()).not.toHaveProperty('disabled')
    await expect(f.owner.prepareExit('retry')).resolves.toEqual({ ok: true })
    expect(saveManager.saveSettingsDiff).toHaveBeenCalledTimes(2)
    await expect(f.owner.commitExit('retry')).resolves.toEqual({ ok: true })
  })
})
