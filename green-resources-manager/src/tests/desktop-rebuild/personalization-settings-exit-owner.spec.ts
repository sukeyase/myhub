import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive, nextTick } from 'vue'
import PersonalizationSettings from '../../components/settings/PersonalizationSettings.vue'
import i18n from '../../locales'

vi.mock('../../utils/NotificationService', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
type Result = { ok: boolean; code?: string }
type Owner = { prepareExit(id: string): Promise<Result>; abortExit(id: string): Result; commitExit(id: string): Promise<Result> }
const wrappers: VueWrapper[] = []
const releases: (() => void)[] = []
const originalApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
function deferred() {
  let resolve!: (value: unknown) => void
  let reject!: (error: Error) => void
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  releases.push(() => resolve(null))
  return { promise, resolve, reject }
}
function fixture(selectImageFile = vi.fn().mockResolvedValue(null)) {
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: { selectImageFile } })
  const settings = reactive({ customAppTitle: 'Original', customAppSubtitle: 'Subtitle', backgroundImagePath: '', appearance: { background: { source: 'none' } } })
  const updateBackground = vi.fn((patch) => {
    settings.backgroundImagePath = patch.path
    return { ok: true }
  })
  const wrapper = mount(PersonalizationSettings, { props: { settings, updateBackground,
    'onUpdate:settings': ({ key, value }: { key: string; value: string }) => { Reflect.set(settings, key, value) } },
    global: { plugins: [i18n] } })
  wrappers.push(wrapper)
  return { wrapper, owner: wrapper.vm as unknown as Owner, settings, updateBackground, selectImageFile }
}
afterEach(async () => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  releases.splice(0).forEach(release => release())
  await flushPromises()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalApi) Object.defineProperty(window, 'electronAPI', originalApi)
  else Reflect.deleteProperty(window, 'electronAPI')
})

describe('Personalization exit owns local drafts and native image picker', () => {
  it('publishes focused title and subtitle drafts, coalesces prepare, locks controls and reopens on abort', async () => {
    const f = fixture()
    const inputs = f.wrapper.findAll('input:not([readonly])')
    await inputs[0].setValue('Unblurred title')
    await inputs[1].setValue('Unblurred subtitle')
    expect(f.settings.customAppTitle).toBe('Original')
    const pending = f.owner.prepareExit('one')
    expect(f.owner.prepareExit('one')).toBe(pending)
    await expect(f.owner.prepareExit('two')).resolves.toEqual({ ok: false, code: 'EXIT_ATTEMPT_BUSY' })
    await expect(pending).resolves.toEqual({ ok: true })
    expect(f.settings.customAppTitle).toBe('Unblurred title')
    expect(f.settings.customAppSubtitle).toBe('Unblurred subtitle')
    expect(f.wrapper.get('fieldset').attributes()).toHaveProperty('disabled')
    expect(f.owner.abortExit('one')).toEqual({ ok: true })
    await nextTick()
    expect(f.wrapper.get('fieldset').attributes()).not.toHaveProperty('disabled')
    await expect(f.owner.prepareExit('one')).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    await expect(f.owner.prepareExit('three')).resolves.toEqual({ ok: true })
    await expect(f.owner.commitExit('three')).resolves.toEqual({ ok: true })
    await expect(f.owner.prepareExit('four')).resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
  })

  it.each(['browse', 'source'])('drains accepted %s image selection before ready and blocks another browse', async entry => {
    const pendingImage = deferred()
    const f = fixture(vi.fn().mockReturnValue(pendingImage.promise))
    if (entry === 'browse') await f.wrapper.get('button.btn-browse').trigger('click')
    else await f.wrapper.get('select').setValue('user')
    let ready = false
    const preparation = f.owner.prepareExit('held').then(result => { ready = true; return result })
    await flushPromises()
    expect(ready).toBe(false)
    await f.wrapper.get('button.btn-browse').trigger('click')
    expect(f.selectImageFile).toHaveBeenCalledTimes(1)
    pendingImage.resolve('/owned/image.png')
    await expect(preparation).resolves.toEqual({ ok: true })
    expect(f.settings.backgroundImagePath).toBe('/owned/image.png')
    expect(f.updateBackground).toHaveBeenCalledWith({ source: 'user', path: '/owned/image.png', enabled: true })
    expect(f.owner.abortExit('held')).toEqual({ ok: true })
  })

  it('accepts cancelled picker without changing saved background', async () => {
    const pendingImage = deferred()
    const f = fixture(vi.fn().mockReturnValue(pendingImage.promise))
    await f.wrapper.get('button.btn-browse').trigger('click')
    const preparation = f.owner.prepareExit('cancel')
    pendingImage.resolve(null)
    await expect(preparation).resolves.toEqual({ ok: true })
    expect(f.updateBackground).not.toHaveBeenCalled()
  })

  it('keeps failed picker exit blocked, then aborts and retries without dropping drafts', async () => {
    vi.stubGlobal('alert', vi.fn())
    const pendingImage = deferred()
    const f = fixture(vi.fn().mockReturnValue(pendingImage.promise))
    await f.wrapper.findAll('input:not([readonly])')[0].setValue('Retain me')
    await f.wrapper.get('button.btn-browse').trigger('click')
    const preparation = f.owner.prepareExit('failed')
    pendingImage.reject(new Error('owned failure'))
    await expect(preparation).resolves.toEqual({ ok: false, code: 'EXIT_OPERATION_FAILED' })
    expect(f.settings.customAppTitle).toBe('Retain me')
    await expect(f.owner.commitExit('failed')).resolves.toEqual({ ok: false, code: 'EXIT_NOT_PREPARED' })
    expect(f.owner.abortExit('failed')).toEqual({ ok: true })
    await expect(f.owner.prepareExit('retry')).resolves.toEqual({ ok: true })
  })

  it('retires an aborted pending attempt while a replacement still waits on the accepted image operation', async () => {
    const pendingImage = deferred()
    const f = fixture(vi.fn().mockReturnValue(pendingImage.promise))
    await f.wrapper.get('button.btn-browse').trigger('click')
    const old = f.owner.prepareExit('old')
    expect(f.owner.abortExit('old')).toEqual({ ok: true })
    await expect(old).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    let ready = false
    const newer = f.owner.prepareExit('new').then(result => { ready = true; return result })
    await flushPromises()
    expect(ready).toBe(false)
    pendingImage.resolve('/owned/late.png')
    await expect(newer).resolves.toEqual({ ok: true })
    expect(f.settings.backgroundImagePath).toBe('/owned/late.png')
  })

  it('settles unmounted preparation without allowing late image emission', async () => {
    const pendingImage = deferred()
    const f = fixture(vi.fn().mockReturnValue(pendingImage.promise))
    await f.wrapper.get('button.btn-browse').trigger('click')
    const preparation = f.owner.prepareExit('unmount')
    f.wrapper.unmount()
    wrappers.splice(wrappers.indexOf(f.wrapper), 1)
    await expect(preparation).resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
    pendingImage.resolve('/owned/stale.png')
    await flushPromises()
    expect(f.updateBackground).not.toHaveBeenCalled()
  })

  it('suppresses text input and blur publication after the owner ends', async () => {
    const f = fixture()
    const [title, subtitle] = f.wrapper.findAll('input:not([readonly])')
    await title.setValue('Draft title')
    await subtitle.setValue('Draft subtitle')
    const vm = f.wrapper.vm as unknown as {
      localCustomAppTitle: string
      localCustomAppSubtitle: string
      onCustomAppTitleInput(value: string): void
      onCustomAppSubtitleInput(value: string): void
      onCustomAppTitleBlur(): void
      onCustomAppSubtitleBlur(): void
    }
    const dispatchEvent = vi.spyOn(window, 'dispatchEvent')
    f.wrapper.unmount()
    wrappers.splice(wrappers.indexOf(f.wrapper), 1)

    vm.onCustomAppTitleInput('Late title')
    vm.onCustomAppSubtitleInput('Late subtitle')
    vm.onCustomAppTitleBlur()
    vm.onCustomAppSubtitleBlur()

    expect(vm.localCustomAppTitle).toBe('Draft title')
    expect(vm.localCustomAppSubtitle).toBe('Draft subtitle')
    expect(f.wrapper.emitted('update:settings')).toBeUndefined()
    expect(dispatchEvent).not.toHaveBeenCalled()
  })
})
