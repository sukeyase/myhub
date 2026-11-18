import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import GlobalAudioPlayer from '../components/GlobalAudioPlayer.vue'
import { createAudioConfirmationListener } from '../utils/audioPlaybackConfirmation'

const availability = vi.hoisted(() => vi.fn())
vi.mock('../services/ResourceAvailabilityService', () => ({ resolveResourceAvailability: availability }))
vi.mock('../utils/achievementUtils', () => ({ unlockAchievement: vi.fn() }))

// Keep Vue's real mounted ref and real DOM Audio instances. Only the platform
// decoder boundary is simulated: Happy DOM cannot load/decode an audio file.
let wrapper: VueWrapper<any>
let loaded: HTMLMediaElement[]
let finishPlay: () => void
let failPlay: (reason: Error) => void
let play: ReturnType<typeof vi.spyOn>
let cleanupConfirmation: () => void
let confirmed: ReturnType<typeof vi.fn<() => void>>
const track = { id: 'cold', name: 'Cold track', filePath: '/synthetic.wav', activityRequestId: 'cold-request' }

beforeEach(() => {
  loaded = []
  availability.mockReset()
  availability.mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: '/synthetic.wav' })
  ;(window as any).electronAPI = { getFileUrl: vi.fn().mockResolvedValue({ success: true, url: 'file:///synthetic.wav' }), showNotification: vi.fn() }
  vi.spyOn(HTMLMediaElement.prototype, 'src', 'set').mockImplementation(function (this: HTMLMediaElement, value: string) { this.setAttribute('src', value) })
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (this: HTMLMediaElement) { if (this.getAttribute('src')) loaded.push(this) })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => new Promise<void>((resolve, reject) => { finishPlay = resolve; failPlay = reject }))
  confirmed = vi.fn()
  cleanupConfirmation = createAudioConfirmationListener(track.activityRequestId, confirmed)
  wrapper = mount(GlobalAudioPlayer, { attachTo: document.body })
})
afterEach(() => { cleanupConfirmation(); wrapper.unmount(); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete (window as any).electronAPI })

function assertUncommitted() {
  expect(wrapper.vm.currentAudio).toBeNull()
  expect(wrapper.vm.playlist).toEqual([])
  expect(wrapper.vm.currentIndex).toBe(-1)
  expect(confirmed).not.toHaveBeenCalled()
  expect(wrapper.emitted('audio-started')).toBeUndefined()
}
async function readyBoth() {
  await flushPromises()
  expect(loaded).toHaveLength(1)
  expect(loaded[0]).toBeInstanceOf(HTMLAudioElement)
  expect(loaded[0]).not.toBe(wrapper.get('audio').element)
  loaded[0].dispatchEvent(new Event('canplay'))
  await flushPromises()
  expect(loaded[1]).toBe(wrapper.get('audio').element)
  loaded[1].dispatchEvent(new Event('canplay'))
  await flushPromises()
}

describe('cold mounted global audio lifecycle', () => {
  it('keeps the real media node mounted while every empty-player control is hidden', () => {
    expect(wrapper.vm.$refs.audioElement).toBe(wrapper.get('audio').element)
    expect(wrapper.get('.global-audio-player').isVisible()).toBe(false)
    wrapper.findAll('button, input').forEach(control => expect(control.isVisible()).toBe(false))
    expect(wrapper.get('audio').element.volume).toBe(0.7)
  })

  it('handles the cold context-play event and confirms only after decoder and play success', async () => {
    window.dispatchEvent(new CustomEvent('global-play-audio', { detail: track }))
    await flushPromises()
    assertUncommitted()
    loaded[0].dispatchEvent(new Event('canplay'))
    await flushPromises()
    assertUncommitted()
    expect(loaded[1]).toBe(wrapper.get('audio').element)
    loaded[1].dispatchEvent(new Event('canplay'))
    await flushPromises()
    assertUncommitted()
    expect(play).toHaveBeenCalledTimes(1)
    finishPlay()
    await flushPromises()
    expect(wrapper.vm.currentAudio.id).toBe(track.id)
    expect(wrapper.vm.playlist).toHaveLength(1)
    expect(confirmed).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('audio-started')).toHaveLength(1)
    expect(wrapper.get('.global-audio-player').isVisible()).toBe(true)
  })

  it.each(['probe', 'real'])('does not commit when %s media loading fails', async stage => {
    const result = wrapper.vm.playAudio(track).catch((error: Error) => error)
    await flushPromises()
    if (stage === 'real') { loaded[0].dispatchEvent(new Event('canplay')); await flushPromises() }
    loaded[stage === 'probe' ? 0 : 1].dispatchEvent(new Event('error'))
    expect(await result).toEqual(new Error('PLAY_FAILED'))
    assertUncommitted()
    expect(wrapper.get('.global-audio-player').isVisible()).toBe(false)
  })

  it('does not commit on rejected native play', async () => {
    const result = wrapper.vm.playAudio(track).catch((error: Error) => error)
    await readyBoth()
    failPlay(new Error('decoder rejected'))
    expect(await result).toEqual(new Error('PLAY_FAILED'))
    assertUncommitted()
  })

  it('does not begin media loading when availability rejects the resource', async () => {
    availability.mockResolvedValue({ success: false, status: 'FILE_NOT_FOUND' })
    await expect(wrapper.vm.playAudio(track)).rejects.toThrow('FILE_NOT_FOUND')
    expect(loaded).toEqual([])
    expect(play).not.toHaveBeenCalled()
    assertUncommitted()
  })

  it('reuses the singleton node after clearing and preserves hide/show focus', async () => {
    const media = wrapper.get('audio').element
    const first = wrapper.vm.playAudio(track)
    await readyBoth(); finishPlay(); await first
    await wrapper.vm.$nextTick()
    wrapper.vm.hidePlayer(); await wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(wrapper.get('.show-player-btn').element)
    wrapper.vm.showPlayer(); await wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(wrapper.get('.hide-btn').element)
    wrapper.vm.clearPlaylist(); await wrapper.vm.$nextTick()
    expect(wrapper.get('.global-audio-player').isVisible()).toBe(false)
    expect(wrapper.get('audio').element).toBe(media)
    loaded = []
    const second = wrapper.vm.playAudio({ ...track, id: 'again', activityRequestId: null })
    await readyBoth(); finishPlay(); await second
    expect(wrapper.vm.currentAudio.id).toBe('again')
    expect(wrapper.get('audio').element).toBe(media)
  })

  it('removes global listeners and clears media on unmount', async () => {
    const media = wrapper.get('audio').element
    wrapper.unmount()
    window.dispatchEvent(new CustomEvent('global-play-audio', { detail: track }))
    await flushPromises()
    expect(availability).not.toHaveBeenCalled()
    expect(media.getAttribute('src')).toBe('')
  })
})
