import { isProxy } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ResolvedCoverImage from '../components/common/ResolvedCoverImage.vue'
import UnifiedCoverStudioHost from '../components/cover/UnifiedCoverStudioHost.vue'
import { openUnifiedCoverStudio, unifiedCoverStudioRequest } from '../composables/useUnifiedCoverStudio'
import UnifiedCoverStudioModal from '../components/cover/UnifiedCoverStudioModal.vue'
import type { CoverStudioTarget, CoverStudioSource } from '../types/coverStudio'

const member: CoverStudioSource = { kind: 'album', resourceType: 'ImageAlbum', resourceId: 'album', name: '书签页', pageIndex: 4, src: 'file:///fixture/bookmark.png' }
const videoSource: CoverStudioSource = { kind: 'video', resourceType: 'Video', resourceId: 'video', name: '测试视频', src: 'file:///fixture/video.mp4' }
const group: CoverStudioTarget = { targetKind: 'media_group', targetType: '', targetId: 'group' }
const videoTarget: CoverStudioTarget = { targetKind: 'resource', targetType: 'Video', targetId: 'video' }
let urls = 0
let unmount: (() => void) | undefined

const success = { ok: true, override: null }
const api = {
  coverStudioGetOverride: vi.fn(),
  coverStudioListSources: vi.fn(),
  coverStudioSaveFromBytes: vi.fn(),
  coverStudioSaveFromMember: vi.fn(),
  coverStudioUpdateFocal: vi.fn(),
  coverStudioPickFile: vi.fn(),
  coverStudioGetOverridesBatch: vi.fn(),
  onCoverOverrideChanged: vi.fn(),
}
const jpeg = new Uint8Array([255, 216, 255, 224])

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('electronAPI', api)
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:fixture-${++urls}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  api.coverStudioGetOverride.mockResolvedValue(success)
  for (const write of [api.coverStudioSaveFromBytes, api.coverStudioSaveFromMember, api.coverStudioUpdateFocal]) {
    write.mockImplementation(async (...args: unknown[]) => {
      expect(args.some(isProxy)).toBe(false)
      expect(structuredClone(args)).toEqual(args)
      return success
    })
  }
})

afterEach(() => {
  unmount?.()
  unmount = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(target: CoverStudioTarget, sources: CoverStudioSource[], initialMember?: CoverStudioSource, defaultSrc?: string) {
  api.coverStudioListSources.mockResolvedValue({ ok: true, sources })
  const wrapper = mount(UnifiedCoverStudioModal, {
    props: { request: { target, initialMember, defaultSrc } },
    global: { stubs: { teleport: true } },
    attachTo: document.body,
  })
  unmount = () => wrapper.unmount()
  await flushPromises()
  return wrapper
}

function button(wrapper: Awaited<ReturnType<typeof open>>, label: string) {
  const control = wrapper.findAll('button').find(candidate => candidate.text() === label)
  if (!control) throw new Error(`Missing button: ${label}`)
  return control
}

describe('unified cover studio', () => {
  it('opens the requested target through the lazily mounted host', async () => {
    api.coverStudioListSources.mockResolvedValue({ ok: true, sources: [member] })
    const host = mount(UnifiedCoverStudioHost, {
      global: { stubs: { teleport: true } },
      attachTo: document.body,
    })
    try {
      expect(host.find('dialog').exists()).toBe(false)
      openUnifiedCoverStudio(group, { label: '测试组合包', initialMember: member })
      await vi.waitFor(() => expect(host.find('dialog').exists()).toBe(true))
      expect(host.get('dialog').text()).toContain('测试组合包')
      expect(api.coverStudioGetOverride).toHaveBeenCalledWith(group)
      await host.get('button[aria-label="关闭"]').trigger('click')
      expect(host.find('dialog').exists()).toBe(false)
    } finally {
      unifiedCoverStudioRequest.value = null
      host.unmount()
    }
  })

  it('keeps Escape in the dialog and lets native cancel dismiss the active layer', async () => {
    api.coverStudioGetOverride.mockResolvedValue({
      ok: true, override: { coverUrl: 'custom-cover://fixture/cover.jpg', focalX: 50, focalY: 18 },
    })
    const wrapper = await open(group, [])
    const dialog = wrapper.get('dialog').element
    const workspaceEscape = vi.fn()
    window.addEventListener('keydown', workspaceEscape)
    try {
      const reset = button(wrapper, '恢复默认自动封面')
      await reset.trigger('click')
      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      wrapper.get('button[aria-label="关闭"]').element.dispatchEvent(escape)
      expect(workspaceEscape).not.toHaveBeenCalled()
      expect(escape.defaultPrevented).toBe(false)

      dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
      await flushPromises()
      expect(button(wrapper, '恢复默认自动封面').exists()).toBe(true)
      expect(wrapper.emitted('close')).toBeUndefined()

      dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
      expect(wrapper.emitted('close')).toHaveLength(1)
    } finally {
      window.removeEventListener('keydown', workspaceEscape)
    }
  })

  it('preselects a package album page and saves through the shared member endpoint', async () => {
    const wrapper = await open(group, [member], member)
    expect(wrapper.get('.cover-studio__canvas img').attributes('src')).toBe(member.src)
    await button(wrapper, '保存封面').trigger('click')
    await flushPromises()
    expect(api.coverStudioSaveFromMember).toHaveBeenCalledWith(group,
      { resourceType: member.resourceType, resourceId: member.resourceId, pageIndex: 4 }, { focalX: 50, focalY: 18 })
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it.each(['dossier_avatar', 'dossier_banner'] as const)('pastes and edits all focal previews for %s', async targetKind => {
    const target = { targetKind, targetType: '', targetId: 'dossier' }
    const wrapper = await open(target, [])
    const blob = new Blob([jpeg], { type: 'image/jpeg' })
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { items: [{ kind: 'file', type: blob.type, getAsFile: () => blob }] } })
    wrapper.get('dialog').element.dispatchEvent(event)
    await flushPromises()
    await button(wrapper, '正中').trigger('click')
    await wrapper.get('.cover-studio__canvas').trigger('keydown', { key: 'ArrowRight', shiftKey: true })
    expect(event.defaultPrevented).toBe(true)
    const previews = wrapper.findAll('figure img')
    expect(previews).toHaveLength(3)
    expect(previews.map(image => (image.element as HTMLImageElement).style.objectPosition)).toEqual(Array(3).fill('55% 50%'))
    await button(wrapper, '保存封面').trigger('click')
    await flushPromises()
    expect(api.coverStudioSaveFromBytes).toHaveBeenCalledWith(target, jpeg, 'image/jpeg', { focalX: 55, focalY: 50 })
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('previews the local picker result and makes no writes when cancelled', async () => {
    api.coverStudioPickFile.mockResolvedValue({ ok: true, bytes: jpeg, mime: 'image/jpeg' })
    const wrapper = await open(group, [])
    await button(wrapper, '选择本地图片').trigger('click')
    await flushPromises()
    expect(api.coverStudioPickFile).toHaveBeenCalledWith(group)
    expect(wrapper.get('.cover-studio__canvas img').attributes('src')).toMatch(/^blob:/)
    await button(wrapper, '取消').trigger('click')
    expect(api.coverStudioSaveFromBytes).toHaveBeenCalledTimes(0)
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
  })

  it('updates an already mounted card on the cover override event emitted by save', async () => {
    let notify: ((target: CoverStudioTarget) => void) | undefined
    api.onCoverOverrideChanged.mockImplementation(callback => { notify = callback; return vi.fn() })
    api.coverStudioGetOverridesBatch.mockResolvedValue({ ok: true, entries: [null] })
    const coverUrl = 'custom-cover://fixture/cover.jpg?v=7'
    api.coverStudioSaveFromMember.mockImplementation(async () => {
      api.coverStudioGetOverridesBatch.mockResolvedValue({ ok: true, entries: [{ coverUrl, focalX: 50, focalY: 50 }] })
      notify?.(group)
      return success
    })
    const card = mount(ResolvedCoverImage, {
      props: { source: 'https://fixture.invalid/default.png', ownerKey: group.targetId, overrideTarget: group },
    })
    try {
      await flushPromises()
      expect(card.get('img').attributes('src')).toBe('https://fixture.invalid/default.png')
      const wrapper = await open(group, [member], member)
      await button(wrapper, '正中').trigger('click')
      await button(wrapper, '保存封面').trigger('click')
      await flushPromises()
      expect(card.get('img').attributes('src')).toBe(coverUrl)
      expect((card.get('img').element as HTMLImageElement).style.objectPosition).toBe('50% 50%')
    } finally {
      card.unmount()
    }
  })

  it('closes in disguise and discards a pending native photo selection', async () => {
    let finish: ((result: unknown) => void) | undefined
    api.coverStudioPickFile.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const wrapper = await open(group, [])
    await button(wrapper, '选择本地图片').trigger('click')
    localStorage.setItem('butter-manager-settings', '{"disguiseMode":true}')
    try {
      window.dispatchEvent(new Event('disguise-mode-changed'))
      finish?.({ ok: true, bytes: jpeg, mime: 'image/jpeg' })
      await flushPromises()
      expect(wrapper.emitted('close')).toHaveLength(1)
      expect(wrapper.find('.cover-studio__canvas img').exists()).toBe(false)
      expect(URL.createObjectURL).not.toHaveBeenCalled()
      expect(api.coverStudioSaveFromBytes).not.toHaveBeenCalled()
    } finally {
      localStorage.removeItem('butter-manager-settings')
    }
  })
  it('can send focal-only edits for a default image over structured-clone IPC', async () => {
    const wrapper = await open(group, [], undefined, member.src)
    await button(wrapper, '正中').trigger('click')
    await button(wrapper, '保存封面').trigger('click')
    await flushPromises()
    expect(api.coverStudioUpdateFocal).toHaveBeenCalledWith(group, { focalX: 50, focalY: 50 })
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('selects a second video inside the native dialog and gives Escape to the open listbox first', async () => {
    const decoderLoad = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
    api.coverStudioListSources.mockResolvedValue({
      ok: true,
      sources: [videoSource, { ...videoSource, resourceId: 'second', name: '第二个视频', src: 'file:///fixture/second.mp4' }],
    })
    const showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true })
    // Mount the real body teleports. jsdom does not implement native modal activation.
    const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: showModal })
    const wrapper = mount(UnifiedCoverStudioModal, { props: { request: { target: videoTarget } }, attachTo: document.body })
    unmount = () => {
      wrapper.unmount()
      if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal)
      else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    }
    await flushPromises()
    expect(showModal).toHaveBeenCalled()
    const dialog = document.querySelector<HTMLDialogElement>('.cover-studio')!
    const trigger = dialog.querySelector<HTMLButtonElement>('[role="combobox"]')!
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(new DOMRect(50, 40, 400, 300))
    Object.defineProperties(dialog, {
      clientLeft: { value: 1 },
      clientTop: { value: 1 },
      clientWidth: { value: 398 },
      clientHeight: { value: 298 },
    })
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue(new DOMRect(330, 300, 100, 32))
    const originalHitTest = Object.getOwnPropertyDescriptor(document, 'elementFromPoint')
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => trigger })
    const release = unmount!
    unmount = () => {
      release()
      if (originalHitTest) Object.defineProperty(document, 'elementFromPoint', originalHitTest)
      else Reflect.deleteProperty(document, 'elementFromPoint')
    }

    trigger.click()
    await flushPromises()
    let list = dialog.querySelector<HTMLElement>('[role="listbox"]')!
    expect(list.parentElement).toBe(dialog)
    expect(trigger.getAttribute('aria-controls')).toBe(list.id)
    expect(list.style.left).toBe('234px')
    expect(list.style.width).toBe('156px')
    expect(list.style.top).toBe('253px')
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await flushPromises()
    expect(dialog.querySelector('[role="listbox"]')).toBeNull()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(document.activeElement).toBe(trigger)

    trigger.click()
    await flushPromises()
    const cancel = new Event('cancel', { cancelable: true })
    dialog.dispatchEvent(cancel)
    await flushPromises()
    expect(cancel.defaultPrevented).toBe(true)
    expect(dialog.querySelector('[role="listbox"]')).toBeNull()
    expect(wrapper.emitted('close')).toBeUndefined()

    trigger.click()
    await flushPromises()
    list = dialog.querySelector<HTMLElement>('[role="listbox"]')!
    list.querySelectorAll<HTMLElement>('[role="option"]')[1]!.click()
    await flushPromises()
    expect(trigger.textContent).toContain('第二个视频')
    const currentDecoder = decoderLoad.mock.instances[decoderLoad.mock.instances.length - 1] as HTMLMediaElement
    expect(currentDecoder.getAttribute('src')).toBe('file:///fixture/second.mp4')
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('samples seven frames, captures a precise time and releases its decoder and URLs', async () => {
    let decoder: HTMLMediaElement | undefined
    const seeks: number[] = []
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (this: HTMLMediaElement) {
      if (this.hasAttribute('src')) {
        decoder = this
        Object.defineProperties(this, {
          duration: { value: 100 },
          videoWidth: { value: 1920 },
          videoHeight: { value: 1080 },
          currentTime: {
            get: () => seeks[seeks.length - 1] ?? 0,
            set: (seconds: number) => { seeks.push(seconds); this.dispatchEvent(new Event('seeked')) },
          },
        })
        this.dispatchEvent(new Event('loadeddata'))
      }
    })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as never)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob([jpeg], { type: 'image/jpeg' })))
    const wrapper = await open(videoTarget, [videoSource])
    await vi.waitFor(() => expect(wrapper.findAll('[aria-label^="选择 "]')).toHaveLength(7))
    expect(seeks).toEqual([8, 20, 35, 50, 65, 80, 92])
    await wrapper.get('[aria-label="选择 35% 帧"]').trigger('click')
    expect(wrapper.get('[aria-label="选择 35% 帧"]').attributes('aria-pressed')).toBe('true')
    await wrapper.get('input[type="range"]').setValue(41.2)
    await button(wrapper, '截取当前帧').trigger('click')
    await flushPromises()
    expect(seeks[seeks.length - 1]).toBe(41.2)
    await button(wrapper, '保存封面').trigger('click')
    await flushPromises()
    expect(api.coverStudioSaveFromBytes).toHaveBeenCalledWith(videoTarget, jpeg, 'image/jpeg', { focalX: 50, focalY: 18 })
    expect(wrapper.emitted('close')).toHaveLength(1)
    unmount?.()
    unmount = undefined
    expect(decoder?.hasAttribute('src')).toBe(false)
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(2)
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(9)
  })
})
