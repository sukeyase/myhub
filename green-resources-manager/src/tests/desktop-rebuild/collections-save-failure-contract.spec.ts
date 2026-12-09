import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, onMounted, onUnmounted, type App, type Plugin } from 'vue'
import CollectionsView from '../../pages/CollectionsView.vue'
import FunTag from '../../fun-ui/basic/Tag/FunTag.vue'
import i18n, { getCurrentLanguage, setLanguage } from '../../locales'

interface VideoRecord {
  id: string
  name: string
  thumbnail?: string
  series?: string
  duration?: number
}

interface VideoCollection {
  id: string
  name: string
  description: string
  tags: string[]
  actors: string[]
  series: string
  videoIds: string[]
  thumbnail: string
}

const collectionsBoundary = vi.hoisted(() => ({
  loadCollections: vi.fn<() => Promise<VideoCollection[]>>(),
  saveCollections: vi.fn<(collections: VideoCollection[]) => Promise<boolean>>(),
  videos: [] as VideoRecord[],
}))

vi.mock('../../utils/VideoManager.ts', () => ({
  default: class VideoManagerMock {
    async loadVideos(): Promise<void> {}
    getVideos(): VideoRecord[] { return collectionsBoundary.videos }
  },
}))

vi.mock('../../utils/SaveManager.ts', () => ({
  default: {
    loadCollections: () => collectionsBoundary.loadCollections(),
    saveCollections: (collections: VideoCollection[]) => collectionsBoundary.saveCollections(collections),
  },
}))

type MountedWrapper = ReturnType<typeof mount>
type Locale = 'zh-CN' | 'zh-TW' | 'en' | 'ja'
type CleanupFailure = Error & { cleanupErrors: unknown[] }

interface OwnedMount {
  host: HTMLDivElement
  appCapturePlugin: Plugin
  app?: App
  wrapper?: MountedWrapper
  wrapperUnmounted: boolean
}

const LOCALES: readonly Locale[] = ['zh-CN', 'zh-TW', 'en', 'ja']
const COLLECTIONS_OVERLAY = '.grm-desktop-collections__overlay'
const COLLECTIONS_CARD = '.grm-desktop-collections__card'
const SAVE_FAILED_KEY = 'collections.saveFailed'
const SAVING_KEY = 'collections.saving'

const ownedMounts = new Set<OwnedMount>()
const ownedAuxiliaryHosts = new Set<HTMLElement>()
const heldSaveGates = new Set<HeldSaveGate>()
let preexistingTeleports = new Set<HTMLElement>()
let ownedTeleports = new Set<HTMLElement>()
let previousElectronApiDescriptor: PropertyDescriptor | undefined
let previousLocale: string = 'zh-CN'
let previousDocumentLanguage = ''
let previousSavedLanguage: string | null = null
let selectImageFileMock = vi.fn<() => Promise<string>>()

interface HeldSaveGate {
  promise: Promise<boolean>
  resolve(value: boolean): void
  reject(reason?: unknown): void
  release(): void
  readonly settled: boolean
}

function existingCollection(): VideoCollection {
  return {
    id: 'existing-collection',
    name: 'Existing evening archive',
    description: 'A collection that must remain unchanged.',
    tags: ['archived'],
    actors: ['Original actor'],
    series: 'Original series',
    videoIds: ['existing-video'],
    thumbnail: '',
  }
}

function videoFixtures(): VideoRecord[] {
  return [
    { id: 'clip-evening', name: 'Evening walk', thumbnail: '' },
    { id: 'clip-rain', name: 'Rain at the station', thumbnail: '' },
  ]
}

function requireSingleNewCollection(
  collections: VideoCollection[] | undefined,
  expectedName: string,
): VideoCollection {
  expect(collections).toHaveLength(2)
  if (!collections) throw new Error('Expected the SaveManager boundary to receive a collection snapshot')

  const existing = collections.find((collection) => collection.id === existingCollection().id)
  expect(collections.filter((collection) => collection.id === existingCollection().id)).toHaveLength(1)
  expect(existing).toEqual(existingCollection())

  const newRecords = collections.filter((collection) => collection.id !== existingCollection().id)
  expect(newRecords).toHaveLength(1)
  const namedCandidates = newRecords.filter((collection) => collection.name === expectedName)
  expect(namedCandidates).toHaveLength(1)
  const candidate = newRecords.find((collection) => collection.name === expectedName)
  if (!candidate) throw new Error(`Expected one new collection named "${expectedName}"`)
  expect(candidate.id).not.toBe(existingCollection().id)
  return candidate
}

function deferredSave(): HeldSaveGate {
  let resolvePromise: (value: boolean) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  let settled = false
  const promise = new Promise<boolean>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })

  const settle = (action: () => void) => {
    if (settled) return
    settled = true
    action()
  }

  const gate: HeldSaveGate = {
    promise,
    resolve(value) { settle(() => resolvePromise(value)) },
    reject(reason) { settle(() => rejectPromise(reason)) },
    release() { settle(() => resolvePromise(false)) },
    get settled() { return settled },
  }
  heldSaveGates.add(gate)
  return gate
}

function translated(key: string): string {
  const dynamicTranslate = i18n.global.t as unknown as (messageKey: string) => string
  return dynamicTranslate(key)
}

function collectNewTeleports(): void {
  for (const overlay of Array.from(document.body.querySelectorAll<HTMLElement>(COLLECTIONS_OVERLAY))) {
    if (!preexistingTeleports.has(overlay)) ownedTeleports.add(overlay)
  }
}

function currentOverlay(): HTMLElement | null {
  collectNewTeleports()
  const connected = Array.from(ownedTeleports).filter((overlay) => overlay.isConnected)
  return connected[connected.length - 1] ?? null
}

function currentDialog(): HTMLElement | null {
  return currentOverlay()?.querySelector<HTMLElement>('.grm-desktop-collections__dialog') ?? null
}

function requireDialog(): HTMLElement {
  const dialog = currentDialog()
  if (!dialog) throw new Error('Expected the public collections form dialog to be open')
  return dialog
}

function fieldControl<T extends HTMLInputElement | HTMLTextAreaElement = HTMLInputElement>(
  field: string,
  selector = 'input',
): T {
  const control = currentDialog()?.querySelector<T>(
    `.grm-desktop-collections__field--${field} ${selector}`,
  )
  if (!control) throw new Error(`Expected the public ${field} form control`)
  return control
}

function setFieldValue(control: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  control.value = value
  control.dispatchEvent(new Event('input', { bubbles: true }))
}

function requireForm(): HTMLFormElement {
  const form = currentDialog()?.querySelector<HTMLFormElement>('.grm-desktop-collections__form')
  if (!form) throw new Error('Expected the public collections form')
  return form
}

function submitForm(): void {
  requireForm().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
}

function createButton(): HTMLButtonElement {
  const button = currentDialog()?.querySelector<HTMLButtonElement>(
    '.grm-desktop-collections__dialog-footer .grm-desktop-collections__primary-action',
  )
  if (!button) throw new Error('Expected the public create button')
  return button
}

function cardNames(wrapper: MountedWrapper): string[] {
  return wrapper.findAll(`${COLLECTIONS_CARD} .grm-desktop-collections__title`)
    .map((title) => title.text().trim())
}

function isFieldset(element: Element): element is HTMLFieldSetElement {
  return element.tagName === 'FIELDSET'
}

function isDisabledByFieldset(control: Element): boolean {
  let ancestor = control.parentElement
  while (ancestor) {
    if (isFieldset(ancestor) && ancestor.disabled) {
      const firstLegend = Array.from(ancestor.children).find((child) => child.tagName === 'LEGEND')
      if (!firstLegend?.contains(control)) return true
    }
    ancestor = ancestor.parentElement
  }
  return false
}

function isEffectivelyDisabled(control: Element): boolean {
  return control.matches(':disabled') || isDisabledByFieldset(control)
}

function visibleTags(): string[] {
  return Array.from(currentDialog()?.querySelectorAll<HTMLElement>('.grm-desktop-collections__field--tags .fun-tag') ?? [])
    .map((tag) => tag.querySelector<HTMLElement>('.fun-tag__text')?.textContent?.trim() ?? '')
}

function selectedVideoNames(): string[] {
  return Array.from(currentDialog()?.querySelectorAll<HTMLElement>('.video-item.selected .video-title') ?? [])
    .map((title) => title.textContent?.trim() ?? '')
}

async function openDialog(wrapper: MountedWrapper): Promise<{ trigger: HTMLButtonElement; dialog: HTMLElement }> {
  const trigger = wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__secondary-action')
    .element as HTMLButtonElement
  trigger.click()
  await flushPromises()
  return { trigger, dialog: requireDialog() }
}

async function addTag(value: string): Promise<void> {
  const input = fieldControl('tags', '.tag-input')
  setFieldValue(input, value)
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  await nextTick()
}

async function selectVideo(name: string): Promise<void> {
  const item = Array.from(requireDialog().querySelectorAll<HTMLElement>('.video-item'))
    .find((candidate) => candidate.querySelector('.video-title')?.textContent?.trim() === name)
  if (!item) throw new Error(`Expected the public video choice "${name}"`)
  item.click()
  await nextTick()
}

async function fillDraft(name: string, tag: string, videoName: string): Promise<void> {
  setFieldValue(fieldControl('name'), name)
  setFieldValue(fieldControl('series'), 'Quiet evenings')
  setFieldValue(fieldControl('actors'), 'A. Example, B. Example')
  fieldControl('actors').dispatchEvent(new Event('blur', { bubbles: true }))
  await addTag(tag)
  setFieldValue(fieldControl<HTMLTextAreaElement>('description', 'textarea'), 'Saved for a later watch.')
  await selectVideo(videoName)
}

function expectRecoverableFailure(wrapper: MountedWrapper, expectedName: string, expectedTag: string, expectedVideo: string): void {
  expect(cardNames(wrapper)).toEqual([existingCollection().name])
  expect(currentDialog()).not.toBeNull()
  expect(fieldControl('name').value).toBe(expectedName)
  expect(fieldControl('name').matches(':disabled')).toBe(false)
  expect(createButton().disabled).toBe(false)
  expect(visibleTags()).toEqual([expectedTag])
  expect(selectedVideoNames()).toEqual([expectedVideo])

  const error = currentDialog()?.querySelector<HTMLElement>('[role="alert"]')
  expect(error?.textContent?.trim()).toBe(translated(SAVE_FAILED_KEY))
  expect(translated(SAVE_FAILED_KEY)).not.toBe(SAVE_FAILED_KEY)
}

function createOwnedMount(): OwnedMount {
  const host = document.createElement('div')
  host.dataset.collectionsSaveFailureHost = 'true'
  let owner: OwnedMount
  const appCapturePlugin: Plugin = {
    install(app: App) {
      owner.app = app
    },
  }
  owner = { host, appCapturePlugin, wrapperUnmounted: false }
  ownedMounts.add(owner)
  document.body.append(host)
  return owner
}

function mountIntoOwnedMount(
  owner: OwnedMount,
  mountInner: (host: HTMLDivElement, appCapturePlugin: Plugin) => MountedWrapper,
): MountedWrapper {
  const wrapper = mountInner(owner.host, owner.appCapturePlugin)
  owner.wrapper = wrapper
  return wrapper
}

function mountOwned(
  mountInner: (host: HTMLDivElement, appCapturePlugin: Plugin) => MountedWrapper,
): MountedWrapper {
  const owner = createOwnedMount()
  return mountIntoOwnedMount(owner, mountInner)
}

function mountCollections(): MountedWrapper {
  return mountOwned((host, appCapturePlugin) => mount(CollectionsView, {
    attachTo: host,
    global: {
      plugins: [appCapturePlugin, i18n],
      components: { FunTag },
      stubs: {
        AppIcon: { template: '<span aria-hidden="true" />' },
      },
    },
  }))
}

function cleanupFailure(errors: unknown[]): CleanupFailure {
  const error = new Error(`Collections fixture cleanup recorded ${errors.length} error(s)`) as CleanupFailure
  error.cleanupErrors = errors
  return error
}

async function attemptCleanup(errors: unknown[], action: () => unknown | Promise<unknown>): Promise<void> {
  try {
    await action()
  } catch (error) {
    errors.push(error)
  }
}

function ownerFor(wrapper: MountedWrapper): OwnedMount {
  const owner = Array.from(ownedMounts).find((candidate) => candidate.wrapper === wrapper)
  if (!owner) throw new Error('Expected the wrapper to have a registered owned VTU app')
  return owner
}

async function cleanupOwned(): Promise<void> {
  const errors: unknown[] = []
  const mounts = Array.from(ownedMounts)
  const gates = Array.from(heldSaveGates)

  try {
    await attemptCleanup(errors, collectNewTeleports)
    for (const owner of mounts) {
      let wrapperUnmountFailed = false
      if (owner.wrapper && !owner.wrapperUnmounted) {
        try {
          owner.wrapper.unmount()
          owner.wrapperUnmounted = true
        } catch (error) {
          errors.push(error)
          wrapperUnmountFailed = true
        }
      }
      if ((!owner.wrapper || wrapperUnmountFailed) && owner.app) {
        await attemptCleanup(errors, () => owner.app?.unmount())
      }
    }
  } finally {
    for (const gate of gates) await attemptCleanup(errors, () => gate.release())
    await attemptCleanup(errors, () => Promise.allSettled(gates.map((gate) => gate.promise)))
    for (let drain = 0; drain < 2; drain += 1) {
      await attemptCleanup(errors, () => flushPromises())
    }

    await attemptCleanup(errors, collectNewTeleports)
    for (const overlay of ownedTeleports) await attemptCleanup(errors, () => overlay.remove())
    for (const host of ownedAuxiliaryHosts) await attemptCleanup(errors, () => host.remove())
    for (const owner of mounts) await attemptCleanup(errors, () => owner.host.remove())

    if (previousElectronApiDescriptor) {
      await attemptCleanup(errors, () => Object.defineProperty(window, 'electronAPI', previousElectronApiDescriptor))
    } else {
      await attemptCleanup(errors, () => Reflect.deleteProperty(window, 'electronAPI'))
    }
    await attemptCleanup(errors, () => setLanguage(previousLocale))
    if (previousSavedLanguage === null) {
      await attemptCleanup(errors, () => localStorage.removeItem('app-language'))
    } else {
      await attemptCleanup(errors, () => localStorage.setItem('app-language', previousSavedLanguage))
    }
    await attemptCleanup(errors, () => { document.documentElement.lang = previousDocumentLanguage })

    ownedMounts.clear()
    ownedAuxiliaryHosts.clear()
    heldSaveGates.clear()
    ownedTeleports.clear()
    preexistingTeleports.clear()
  }

  if (errors.length > 0) throw cleanupFailure(errors)
}

beforeEach(() => {
  preexistingTeleports = new Set(Array.from(document.body.querySelectorAll<HTMLElement>(COLLECTIONS_OVERLAY)))
  ownedTeleports = new Set()
  previousElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  previousLocale = getCurrentLanguage()
  previousDocumentLanguage = document.documentElement.lang
  previousSavedLanguage = localStorage.getItem('app-language')

  setLanguage('zh-CN')
  collectionsBoundary.loadCollections.mockReset().mockImplementation(async () => [existingCollection()])
  collectionsBoundary.saveCollections.mockReset().mockResolvedValue(true)
  collectionsBoundary.videos = videoFixtures()
  selectImageFileMock = vi.fn<() => Promise<string>>().mockResolvedValue('covers/selected-cover.jpg')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: { selectImageFile: selectImageFileMock },
  })
})

afterEach(async () => {
  const errors: unknown[] = []
  try {
    await cleanupOwned()
  } catch (error) {
    errors.push(error)
  }
  await attemptCleanup(errors, () => vi.restoreAllMocks())
  if (errors.length > 0) throw cleanupFailure(errors)
})

describe('视频合集保存失败恢复与单次提交公开合同', () => {
  it.each(LOCALES)('%s 保存返回 false 时保留旧合集、表单草稿并显示本地化错误', async (locale) => {
    setLanguage(locale)
    collectionsBoundary.saveCollections.mockResolvedValueOnce(false)
    const wrapper = mountCollections()
    await flushPromises()
    await openDialog(wrapper)
    await fillDraft('Evening journeys', 'quiet cinema', 'Evening walk')

    submitForm()
    await flushPromises()

    expectRecoverableFailure(wrapper, 'Evening journeys', 'quiet cinema', 'Evening walk')
    expect(collectionsBoundary.saveCollections).toHaveBeenCalledTimes(1)
  })

  it('SaveManager reject 时与 false 一样保留旧合集、草稿和可见错误', async () => {
    collectionsBoundary.saveCollections.mockRejectedValueOnce(new Error('controlled save rejection'))
    const wrapper = mountCollections()
    await flushPromises()
    await openDialog(wrapper)
    await fillDraft('Rainy station notes', 'blue hour', 'Rain at the station')

    submitForm()
    await flushPromises()

    expectRecoverableFailure(wrapper, 'Rainy station notes', 'blue hour', 'Rain at the station')
    expect(collectionsBoundary.saveCollections).toHaveBeenCalledTimes(1)
  })

  it('同一轮重复点击和 form submit 只有一个 pending 保存且没有提前新增卡片', async () => {
    const gate = deferredSave()
    collectionsBoundary.saveCollections.mockImplementation(() => gate.promise)
    const wrapper = mountCollections()
    await flushPromises()
    await openDialog(wrapper)
    setFieldValue(fieldControl('name'), 'Single pending collection')

    try {
      const button = createButton()
      button.click()
      button.click()
      submitForm()
      await nextTick()

      const dialog = requireDialog()
      const form = requireForm()
      const busy = dialog.getAttribute('aria-busy') === 'true' || form.getAttribute('aria-busy') === 'true'
      expect(collectionsBoundary.saveCollections).toHaveBeenCalledTimes(1)
      expect(button.disabled).toBe(true)
      expect(busy).toBe(true)
      expect(dialog.querySelector('[role="status"]')?.textContent?.trim()).toBe(translated(SAVING_KEY))
      expect(cardNames(wrapper)).toEqual([existingCollection().name])
    } finally {
      gate.release()
      await flushPromises()
    }
  })

  it('pending 保存不能关闭、取消、Escape、点击遮罩或重开并清空草稿', async () => {
    const gate = deferredSave()
    collectionsBoundary.saveCollections.mockImplementation(() => gate.promise)
    const wrapper = mountCollections()
    await flushPromises()
    const { trigger, dialog } = await openDialog(wrapper)
    await fillDraft('Do not discard this', 'keep this tag', 'Evening walk')

    try {
      createButton().click()
      await nextTick()

      const close = dialog.querySelector<HTMLButtonElement>('.grm-desktop-collections__icon-action')
      const cancel = dialog.querySelector<HTMLButtonElement>('.grm-desktop-collections__secondary-action')
      const overlay = currentOverlay()
      close?.click()
      cancel?.click()
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      overlay?.click()
      trigger.click()
      await nextTick()

      expect(currentDialog()).toBe(dialog)
      expect(dialog.isConnected).toBe(true)
      expect(fieldControl('name').value).toBe('Do not discard this')
      expect(visibleTags()).toEqual(['keep this tag'])
      expect(selectedVideoNames()).toEqual(['Evening walk'])
      expect(collectionsBoundary.saveCollections).toHaveBeenCalledTimes(1)

      gate.resolve(false)
      await flushPromises()
      expectRecoverableFailure(wrapper, 'Do not discard this', 'keep this tag', 'Evening walk')
    } finally {
      gate.release()
      await flushPromises()
    }
  })

  it('pending 保存期间字段、Tag、视频选择/清空和缩略图选择都不能改动本次快照', async () => {
    const gate = deferredSave()
    collectionsBoundary.saveCollections.mockImplementation(() => gate.promise)
    const wrapper = mountCollections()
    await flushPromises()
    await openDialog(wrapper)
    await fillDraft('Pending snapshot', 'first tag', 'Evening walk')

    try {
      createButton().click()
      await nextTick()

      const dialog = requireDialog()
      const form = requireForm()
      const firstArgument = collectionsBoundary.saveCollections.mock.calls[0]?.[0]
      const firstSnapshot = firstArgument ? JSON.stringify(firstArgument) : ''
      const controls = Array.from(form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input, textarea, select'))
      const fieldset = form.querySelector<HTMLFieldSetElement>('fieldset.grm-desktop-collections__fields-grid')
      expect(controls.length).toBeGreaterThan(0)
      expect(fieldset).not.toBeNull()
      expect(fieldset?.disabled).toBe(true)
      expect(controls.every((control) => fieldset?.contains(control))).toBe(true)
      expect(controls.every((control) => control.matches(':disabled') || isDisabledByFieldset(control))).toBe(true)

      const removeTag = dialog.querySelector<HTMLButtonElement>('.fun-tag__close')
      expect(removeTag).not.toBeNull()
      expect(removeTag ? fieldset?.contains(removeTag) : false).toBe(true)
      expect(removeTag ? removeTag.matches(':disabled') || isDisabledByFieldset(removeTag) : false).toBe(true)
      removeTag?.click()
      const tagInput = fieldControl('tags', '.tag-input')
      tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

      const videoField = dialog.querySelector<HTMLElement>('.grm-desktop-collections__video-field')
      expect(videoField?.hasAttribute('inert') || videoField?.getAttribute('aria-disabled') === 'true').toBe(true)
      await selectVideo('Rain at the station')
      const clearButton = dialog.querySelector<HTMLButtonElement>('.btn-clear')
      expect(clearButton ? fieldset?.contains(clearButton) : false).toBe(true)
      expect(clearButton ? clearButton.matches(':disabled') || isDisabledByFieldset(clearButton) : false).toBe(true)
      clearButton?.click()
      const browseButton = dialog.querySelector<HTMLButtonElement>('.grm-desktop-collections__field--thumbnail .btn-browse')
      expect(browseButton ? fieldset?.contains(browseButton) : false).toBe(true)
      expect(browseButton ? browseButton.matches(':disabled') || isDisabledByFieldset(browseButton) : false).toBe(true)
      browseButton?.click()
      await nextTick()

      expect(visibleTags()).toEqual(['first tag'])
      expect(selectedVideoNames()).toEqual(['Evening walk'])
      expect(selectImageFileMock).not.toHaveBeenCalled()
      expect(firstArgument ? JSON.stringify(firstArgument) : '').toBe(firstSnapshot)
    } finally {
      gate.release()
      await flushPromises()
    }
  })

  it('失败后修改并重试成功只增加一个合集且两次保存各自保留提交时的 tags 和视频快照', async () => {
    collectionsBoundary.saveCollections
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true)
    const wrapper = mountCollections()
    await flushPromises()
    const { trigger } = await openDialog(wrapper)
    await fillDraft('First attempt', 'quiet cinema', 'Evening walk')

    submitForm()
    await flushPromises()

    expectRecoverableFailure(wrapper, 'First attempt', 'quiet cinema', 'Evening walk')
    const firstAttempt = collectionsBoundary.saveCollections.mock.calls[0]?.[0]
    const firstAttemptCandidate = requireSingleNewCollection(firstAttempt, 'First attempt')
    const firstAttemptValueSnapshot = JSON.stringify(firstAttempt)
    expect(firstAttemptCandidate).toMatchObject({
      name: 'First attempt',
      series: 'Quiet evenings',
      actors: ['A. Example', 'B. Example'],
      tags: ['quiet cinema'],
      description: 'Saved for a later watch.',
      videoIds: ['clip-evening'],
      thumbnail: '',
    })

    setFieldValue(fieldControl('name'), 'Corrected journey')
    await addTag('rainy day')
    await selectVideo('Rain at the station')
    expect(firstAttemptCandidate).toMatchObject({
      name: 'First attempt',
      tags: ['quiet cinema'],
      videoIds: ['clip-evening'],
    })

    createButton().click()
    await flushPromises()

    expect(collectionsBoundary.saveCollections).toHaveBeenCalledTimes(2)
    expect(JSON.stringify(firstAttempt)).toBe(firstAttemptValueSnapshot)
    expect(firstAttemptCandidate).toMatchObject({
      name: 'First attempt',
      tags: ['quiet cinema'],
      videoIds: ['clip-evening'],
    })
    const retrySnapshot = collectionsBoundary.saveCollections.mock.calls[1]?.[0]
    const retryCandidate = requireSingleNewCollection(retrySnapshot, 'Corrected journey')
    expect(retrySnapshot).not.toBe(firstAttempt)
    expect(retryCandidate).not.toBe(firstAttemptCandidate)
    expect(retryCandidate).toMatchObject({
      name: 'Corrected journey',
      tags: ['quiet cinema', 'rainy day'],
      videoIds: ['clip-evening', 'clip-rain'],
    })
    expect(cardNames(wrapper)).toEqual(['Corrected journey', existingCollection().name])
    expect(currentDialog()).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('严格 true 后关闭、重置草稿、只显示一个新增合集并恢复触发按钮焦点', async () => {
    collectionsBoundary.saveCollections.mockResolvedValueOnce(true)
    const wrapper = mountCollections()
    await flushPromises()
    const { trigger } = await openDialog(wrapper)
    await fillDraft('One saved journey', 'saved tag', 'Evening walk')

    createButton().click()
    await flushPromises()

    expect(collectionsBoundary.saveCollections).toHaveBeenCalledTimes(1)
    expect(cardNames(wrapper)).toEqual(['One saved journey', existingCollection().name])
    expect(currentDialog()).toBeNull()
    expect(document.activeElement).toBe(trigger)

    trigger.click()
    await flushPromises()
    expect(fieldControl('name').value).toBe('')
    expect(visibleTags()).toEqual([])
    expect(selectedVideoNames()).toEqual([])
    expect(collectionsBoundary.saveCollections).toHaveBeenCalledTimes(1)
  })

  it.each([
    { outcome: 'success' as const },
    { outcome: 'rejection' as const },
  ])('卸载中的保存迟到 $outcome 不触碰新 DOM 或焦点', async ({ outcome }) => {
    const gate = deferredSave()
    collectionsBoundary.saveCollections.mockImplementation(() => gate.promise)
    const wrapper = mountCollections()
    await flushPromises()
    await openDialog(wrapper)
    setFieldValue(fieldControl('name'), 'Late completion')

    const otherPageHost = document.createElement('div')
    const focusSentinel = document.createElement('button')
    focusSentinel.textContent = 'Other page control'
    otherPageHost.append(focusSentinel)
    document.body.append(otherPageHost)
    ownedAuxiliaryHosts.add(otherPageHost)

    try {
      createButton().click()
      await nextTick()
      wrapper.unmount()
      ownerFor(wrapper).wrapperUnmounted = true
      focusSentinel.focus()

      if (outcome === 'success') gate.resolve(true)
      else gate.reject(new Error('late controlled rejection'))
      await flushPromises()

      expect(focusSentinel.isConnected).toBe(true)
      expect(document.activeElement).toBe(focusSentinel)
      expect(currentOverlay()).toBeNull()
      expect(otherPageHost.textContent).toBe('Other page control')
    } finally {
      gate.release()
      await flushPromises()
    }
  })
})

describe('视频合集保存失败测试夹具生命周期与清理保护', () => {
  it('字段禁用语义遵循 disabled fieldset、首个 legend 豁免和显式 disabled', () => {
    const disabledFieldset = document.createElement('fieldset')
    disabledFieldset.disabled = true
    const firstLegend = document.createElement('legend')
    const legendInput = document.createElement('input')
    firstLegend.append(legendInput)
    const fieldsetInput = document.createElement('input')
    disabledFieldset.append(firstLegend, fieldsetInput)

    const enabledFieldset = document.createElement('fieldset')
    const enabledInput = document.createElement('input')
    enabledFieldset.append(enabledInput)

    const explicitlyDisabledButton = document.createElement('button')
    explicitlyDisabledButton.disabled = true

    expect(disabledFieldset.disabled).toBe(true)
    expect(isDisabledByFieldset(fieldsetInput)).toBe(true)
    expect(fieldsetInput.matches(':disabled') || isDisabledByFieldset(fieldsetInput)).toBe(true)
    expect(isEffectivelyDisabled(fieldsetInput)).toBe(true)
    expect(isDisabledByFieldset(legendInput)).toBe(false)
    expect(isEffectivelyDisabled(legendInput)).toBe(false)
    expect(enabledFieldset.disabled).toBe(false)
    expect(isEffectivelyDisabled(enabledInput)).toBe(false)
    expect(explicitlyDisabledButton.matches(':disabled')).toBe(true)
    expect(isEffectivelyDisabled(explicitlyDisabledButton)).toBe(true)
  })

  it('公开插件捕获 onMounted 失败的真实 VTU app 并通过 app.unmount 清理部分挂载', async () => {
    const owner = createOwnedMount()
    const mountError = new Error('controlled partial-mount lifecycle failure')
    let unmounted = false
    let observedMountError: unknown
    const PartialMountFixture = defineComponent({
      setup() {
        onMounted(() => { throw mountError })
        onUnmounted(() => { unmounted = true })
        return () => h('div', 'partial mount fixture')
      },
    })

    try {
      mountIntoOwnedMount(owner, (host, appCapturePlugin) => mount(PartialMountFixture, {
        attachTo: host,
        global: { plugins: [appCapturePlugin] },
      }))
    } catch (error) {
      observedMountError = error
    }

    expect(observedMountError).toBe(mountError)
    expect(owner.app).toBeDefined()
    expect(owner.wrapper).toBeUndefined()
    expect(owner.host.isConnected).toBe(true)

    const partialApp = owner.app
    if (!partialApp) throw new Error('Expected the public VTU plugin to capture the partial app')
    const appUnmount = vi.spyOn(partialApp, 'unmount')
    await cleanupOwned()

    expect(appUnmount).toHaveBeenCalledTimes(1)
    expect(unmounted).toBe(true)
    expect(owner.host.isConnected).toBe(false)
  })

  it('一个 wrapper.unmount 抛错时仍清理其他 owner、deferred 和全局状态', async () => {
    const expectedElectronApiDescriptor = previousElectronApiDescriptor
    const expectedLocale = previousLocale
    const expectedDocumentLanguage = previousDocumentLanguage
    const expectedSavedLanguage = previousSavedLanguage
    const firstWrapper = mountCollections()
    const secondWrapper = mountCollections()
    await flushPromises()

    const firstOwner = ownerFor(firstWrapper)
    const secondOwner = ownerFor(secondWrapper)
    const firstApp = firstOwner.app
    const secondApp = secondOwner.app
    if (!firstApp || !secondApp) throw new Error('Expected both public VTU apps to be captured')

    const unmountError = new Error('controlled wrapper unmount failure')
    const firstAppUnmount = vi.spyOn(firstApp, 'unmount')
    const secondAppUnmount = vi.spyOn(secondApp, 'unmount')
    vi.spyOn(firstWrapper, 'unmount').mockImplementation(() => { throw unmountError })
    const gate = deferredSave()
    const deferredDrain = vi.fn()
    void gate.promise.then(deferredDrain)
    setLanguage('ja')

    let observedCleanupError: unknown
    try {
      await cleanupOwned()
    } catch (error) {
      observedCleanupError = error
    }

    expect(observedCleanupError).toBeInstanceOf(Error)
    expect((observedCleanupError as CleanupFailure | undefined)?.cleanupErrors).toContain(unmountError)
    expect(firstAppUnmount).toHaveBeenCalledTimes(1)
    expect(secondAppUnmount).toHaveBeenCalledTimes(1)
    expect(firstOwner.host.isConnected).toBe(false)
    expect(secondOwner.host.isConnected).toBe(false)
    expect(gate.settled).toBe(true)
    expect(deferredDrain).toHaveBeenCalledTimes(1)
    expect(Object.getOwnPropertyDescriptor(window, 'electronAPI')).toEqual(expectedElectronApiDescriptor)
    expect(getCurrentLanguage()).toBe(expectedLocale)
    expect(document.documentElement.lang).toBe(expectedDocumentLanguage)
    expect(localStorage.getItem('app-language')).toBe(expectedSavedLanguage)
  })
})
