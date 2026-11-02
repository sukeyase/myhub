import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, nextTick, reactive, shallowRef } from 'vue'
import FunUI from '../../fun-ui'
import i18n from '../../locales'
import ImageSettings from '../../components/settings/ImageSettings.vue'
import { useResourceOpenWithSettingsExit, type ResourceOpenWithSettingsExitOwner } from '../../composables/useResourceOpenWithSettingsExit'
import saveManager from '../../utils/SaveManager'
import alertService from '../../utils/AlertService'
import notify from '../../utils/NotificationService'
import type { ResourceOpenWithSettingsV1 } from '../../types/resourceOpenWith'

vi.mock('../../utils/SaveManager', () => ({ default: { saveSettings: vi.fn(), loadSettings: vi.fn(), setDataDirectory: vi.fn() } }))
vi.mock('../../utils/AlertService', () => ({ default: { error: vi.fn() } }))
vi.mock('../../utils/NotificationService', () => ({ default: { success: vi.fn(), error: vi.fn(), autoSaveSettings: vi.fn(), warning: vi.fn(), info: vi.fn(), toast: vi.fn() } }))

type ExitResult = { ok: true } | { ok: false; code: string }
type ExitOwner = ResourceOpenWithSettingsExitOwner
type CompositeOwner = {
  prepareExit(id: string): Promise<ExitResult>
  commitExit(id: string): Promise<ExitResult>
  abortExit(id: string): ExitResult
}
type ImageSettingsOwner = CompositeOwner & {
  runSettingsTest(command: () => Promise<boolean>): Promise<boolean>
  testImageSettings(): Promise<boolean>
}

const wrappers: VueWrapper[] = []

function own<T extends VueWrapper>(wrapper: T): T {
  wrappers.push(wrapper)
  return wrapper
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(complete => { resolve = complete })
  return { promise, resolve }
}

function createOwner(overrides: Partial<{
  prepareExit(id: string): Promise<unknown>
  commitExit(id: string): Promise<unknown>
  abortExit(id: string): unknown
}> = {}): ExitOwner {
  return {
    prepareExit: overrides.prepareExit ?? vi.fn(async () => ({ ok: true })),
    commitExit: overrides.commitExit ?? vi.fn(async () => ({ ok: true })),
    abortExit: overrides.abortExit ?? vi.fn(() => ({ ok: true })),
  }
}

function mountComposite(pageOwner: ExitOwner, moduleOwner: ExitOwner) {
  const moduleOwnerRef = shallowRef<unknown>(moduleOwner)
  const host = defineComponent({
    setup() {
      return useResourceOpenWithSettingsExit(pageOwner, moduleOwnerRef)
    },
    template: '<div />',
  })
  const wrapper = own(mount(host))
  return { wrapper, owner: wrapper.vm as unknown as CompositeOwner }
}

function imageSettingsFixture(): Record<string, unknown> {
  return {
    image: {
      jpegQuality: 80,
      thumbnailSize: 200,
      cacheSize: 50,
      enableThumbnails: true,
      preloadCount: 3,
      hardwareAcceleration: true,
      renderQuality: 'high',
      detailPageSize: 20,
    },
    videoPlayMode: 'internal',
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(saveManager.loadSettings).mockResolvedValue({ image: {} } as never)
  vi.mocked(saveManager.saveSettings).mockResolvedValue(true)
  vi.mocked(alertService.error).mockResolvedValue(undefined as never)
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.restoreAllMocks()
})

describe('resource open-with settings exit composition', () => {
  it('prepares both the original page owner and shared module before allowing commit', async () => {
    const pagePreparation = deferred<unknown>()
    const modulePreparation = deferred<unknown>()
    const pageOwner = createOwner({ prepareExit: vi.fn(() => pagePreparation.promise) })
    const moduleOwner = createOwner({ prepareExit: vi.fn(() => modulePreparation.promise) })
    const { owner } = mountComposite(pageOwner, moduleOwner)

    const preparation = owner.prepareExit('combined')
    expect(pageOwner.prepareExit).toHaveBeenCalledWith('combined')
    expect(moduleOwner.prepareExit).toHaveBeenCalledWith('combined')
    pagePreparation.resolve({ ok: true })
    await flushPromises()
    let ready = false
    void preparation.then(result => { ready = result.ok })
    expect(ready).toBe(false)

    modulePreparation.resolve({ ok: true })
    await expect(preparation).resolves.toEqual({ ok: true })
    await expect(owner.commitExit('combined')).resolves.toEqual({ ok: true })
    expect(pageOwner.commitExit).toHaveBeenCalledWith('combined')
    expect(moduleOwner.commitExit).toHaveBeenCalledWith('combined')
    await expect(owner.commitExit('combined')).resolves.toEqual({ ok: true })
  })

  it('keeps both owners available for abort and a fresh retry after either preparation fails', async () => {
    const pageOwner = createOwner({
      prepareExit: vi.fn(async () => ({ ok: false, code: 'PAGE_TEST_FAILED' })),
    })
    const moduleOwner = createOwner()
    const { owner } = mountComposite(pageOwner, moduleOwner)

    await expect(owner.prepareExit('failed')).resolves.toEqual({ ok: false, code: 'PAGE_TEST_FAILED' })
    expect(owner.abortExit('failed')).toEqual({ ok: true })
    expect(pageOwner.abortExit).toHaveBeenCalledWith('failed')
    expect(moduleOwner.abortExit).toHaveBeenCalledWith('failed')
    await expect(owner.prepareExit('failed')).resolves.toEqual({ ok: false, code: 'STALE_EXIT_ATTEMPT' })
    await expect(owner.prepareExit('retry')).resolves.toEqual({ ok: false, code: 'PAGE_TEST_FAILED' })
  })

  it('fails closed if a later child commit fails after the earlier page owner committed', async () => {
    const pageOwner = createOwner()
    const moduleOwner = createOwner({
      commitExit: vi.fn(async () => ({ ok: false, code: 'MODULE_COMMIT_FAILED' })),
    })
    const { owner } = mountComposite(pageOwner, moduleOwner)

    await expect(owner.prepareExit('partial')).resolves.toEqual({ ok: true })
    await expect(owner.commitExit('partial')).resolves.toEqual({ ok: false, code: 'MODULE_COMMIT_FAILED' })
    await expect(owner.prepareExit('next')).resolves.toEqual({ ok: false, code: 'EXIT_OWNER_ENDED' })
  })
})

describe('ImageSettings retains its existing verification exit owner', () => {
  it('holds a failed open-with draft across an aborted exit and allows retry before a fresh prepare', async () => {
    const settings = reactive(imageSettingsFixture())
    let attempts = 0
    const saveResourceOpenWith = vi.fn(async (candidate: unknown) => {
      attempts += 1
      if (attempts === 1) return { ok: false, reason: 'SAVE_FAILED' }
      settings.resourceOpenWith = JSON.parse(JSON.stringify(candidate)) as ResourceOpenWithSettingsV1
      return { ok: true }
    })
    const wrapper = own(mount(ImageSettings, {
      props: {
        settings,
        saveSettings: vi.fn().mockResolvedValue(true),
        saveResourceOpenWith,
      },
      global: { plugins: [FunUI, i18n] },
    }))
    const owner = wrapper.vm as unknown as ImageSettingsOwner

    await wrapper.get('select[data-testid="open-with-default-singleImage"]').setValue('system')
    await flushPromises()
    expect(saveResourceOpenWith).toHaveBeenCalledTimes(1)
    expect(settings.resourceOpenWith).toBeUndefined()
    await expect(owner.prepareExit('failed-save')).resolves.toEqual({
      ok: false,
      code: 'OPEN_WITH_SETTINGS_SAVE_FAILED',
    })
    expect(wrapper.get('fieldset').attributes()).toHaveProperty('disabled')
    expect(owner.abortExit('failed-save')).toEqual({ ok: true })
    await nextTick()
    expect(wrapper.get('fieldset').attributes()).not.toHaveProperty('disabled')
    const retryButton = wrapper.get<HTMLButtonElement>('[data-testid="open-with-retry"]')
    expect(retryButton.attributes()).not.toHaveProperty('disabled')
    expect(saveResourceOpenWith).toHaveBeenCalledTimes(1)
    expect(settings.resourceOpenWith).toBeUndefined()

    await retryButton.trigger('click')
    await flushPromises()
    expect(saveResourceOpenWith).toHaveBeenCalledTimes(2)
    expect((settings.resourceOpenWith as ResourceOpenWithSettingsV1).defaults.singleImage).toEqual({ mode: 'system' })
    await expect(owner.prepareExit('retry')).resolves.toEqual({ ok: true })
    expect(owner.abortExit('retry')).toEqual({ ok: true })
  })

  it('drains the original image test command through the composed exit owner', async () => {
    const saveAttempt = deferred<boolean>()
    const saveSettings = vi.fn().mockReturnValueOnce(saveAttempt.promise).mockResolvedValue(true)
    const wrapper = own(mount(ImageSettings, {
      props: {
        settings: imageSettingsFixture(),
        saveSettings,
        saveResourceOpenWith: vi.fn(async () => ({ ok: true })),
      },
      global: { plugins: [FunUI, i18n] },
    }))
    const owner = wrapper.vm as unknown as ImageSettingsOwner
    expect(typeof owner.runSettingsTest).toBe('function')
    expect(typeof owner.testImageSettings).toBe('function')

    const testCommand = owner.testImageSettings()
    const preparation = owner.prepareExit('image-test')
    await flushPromises()
    expect(wrapper.get('fieldset').attributes()).toHaveProperty('disabled')
    saveAttempt.resolve(false)
    await expect(testCommand).resolves.toBe(false)
    await expect(preparation).resolves.toEqual({ ok: false, code: 'SETTINGS_TEST_FAILED' })
    expect(owner.abortExit('image-test')).toEqual({ ok: true })
    expect(alertService.error).toHaveBeenCalledTimes(1)
    await nextTick()
    expect(wrapper.get('fieldset').attributes()).not.toHaveProperty('disabled')

    await expect(owner.testImageSettings()).resolves.toBe(true)
    await expect(owner.prepareExit('retry')).resolves.toEqual({ ok: true })
    expect(notify.success).toHaveBeenCalled()
    expect(alertService.error).toHaveBeenCalledTimes(1)
  })
})
