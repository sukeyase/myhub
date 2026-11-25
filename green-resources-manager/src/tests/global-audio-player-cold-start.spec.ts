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
async function readyTrackFrom(firstLoadIndex: number) {
  await flushPromises()
  loaded[firstLoadIndex].dispatchEvent(new Event('canplay'))
  await flushPromises()
  loaded[firstLoadIndex + 1].dispatchEvent(new Event('canplay'))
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

  it('restores a confirmed audio position and serializes bounded checkpoints through pause and finish', async () => {
    const readPlayback = vi.fn(async () => ({
      ok: true,
      progress: { positionMs: 45_000, durationMs: 120_000, completed: false, updatedAtMs: 1 },
    }))
    const beginPlayback = vi.fn(async () => ({ ok: true, lease: 'audio-lease', progress: null }))
    const updatePlayback = vi.fn(async () => ({ ok: true }))
    const closePlayback = vi.fn(async () => ({ ok: true }))
    Object.assign(window.electronAPI, { readPlayback, beginPlayback, updatePlayback, closePlayback })

    const audio = { ...track, id: 'resume-audio' }
    const request = wrapper.vm.playAudio(audio)
    await flushPromises()
    loaded[0].dispatchEvent(new Event('canplay'))
    await flushPromises()
    const media = wrapper.get('audio').element as HTMLAudioElement
    Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
    media.dispatchEvent(new Event('canplay'))
    await flushPromises()

    expect(readPlayback).toHaveBeenCalledExactlyOnceWith({ resourceType: 'audio', resourceId: 'resume-audio' })
    expect(beginPlayback).not.toHaveBeenCalled()
    expect(media.currentTime).toBe(45)
    finishPlay()
    await request
    expect(beginPlayback).not.toHaveBeenCalled()
    media.currentTime = 45
    media.dispatchEvent(new Event('playing'))
    await flushPromises()
    expect(beginPlayback).toHaveBeenCalledExactlyOnceWith({ resourceType: 'audio', resourceId: 'resume-audio' })
    expect(wrapper.vm.playbackProgressSession.lease).toBe('audio-lease')
    expect(updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'audio-lease', sequence: 1, positionMs: 45_000, durationMs: 120_000, completed: false,
    })

    media.currentTime = 52
    wrapper.vm.playbackProgressSession.lastWriteAtMs = Date.now() - 10_001
    media.dispatchEvent(new Event('timeupdate'))
    await flushPromises()
    expect(updatePlayback).toHaveBeenLastCalledWith({
      lease: 'audio-lease', sequence: 2, positionMs: 52_000, durationMs: 120_000, completed: false,
    })

    media.currentTime = 60
    wrapper.vm.onPause()
    await flushPromises()
    expect(updatePlayback).toHaveBeenLastCalledWith({
      lease: 'audio-lease', sequence: 3, positionMs: 60_000, durationMs: 120_000, completed: false,
    })

    await wrapper.vm.onTrackEnded()
    await flushPromises()
    expect(media.currentTime).toBe(0)
    expect(updatePlayback).toHaveBeenLastCalledWith({
      lease: 'audio-lease', sequence: 4, positionMs: 0, durationMs: 120_000, completed: true,
    })
    expect(closePlayback).toHaveBeenCalledExactlyOnceWith({ lease: 'audio-lease' })
  })

  it.each(['before', 'after'] as const)(
    'starts progress from native playing when the event arrives %s the play promise resolves',
    async order => {
      const beginPlayback = vi.fn(async () => ({ ok: true, lease: `lease-${order}`, progress: null }))
      const updatePlayback = vi.fn(async () => ({ ok: true }))
      Object.assign(window.electronAPI, {
        readPlayback: vi.fn(async () => ({ ok: true, progress: null })),
        beginPlayback,
        updatePlayback,
      })

      const request = wrapper.vm.playAudio({ ...track, id: `event-${order}` })
      await readyBoth()
      const media = wrapper.get('audio').element as HTMLAudioElement
      Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
      media.currentTime = 17

      if (order === 'before') {
        media.dispatchEvent(new Event('playing'))
        await flushPromises()
        expect(beginPlayback).not.toHaveBeenCalled()
      }
      finishPlay()
      await request
      if (order === 'after') media.dispatchEvent(new Event('playing'))
      await flushPromises()

      expect(beginPlayback).toHaveBeenCalledExactlyOnceWith({ resourceType: 'audio', resourceId: `event-${order}` })
      expect(wrapper.vm.playbackProgressSession.lease).toBe(`lease-${order}`)
      expect(updatePlayback).toHaveBeenCalledExactlyOnceWith({
        lease: `lease-${order}`, sequence: 1, positionMs: 17_000, durationMs: 120_000, completed: false,
      })
    },
  )

  it('queues the newest accepted track behind a stale begin and closes only the stale lease', async () => {
    let resolveBeginA!: (value: { ok: true; lease: string; progress: null }) => void
    const beginPlayback = vi.fn(({ resourceId }: { resourceType: string; resourceId: string }) => {
      if (resourceId === 'track-a') {
        return new Promise<{ ok: true; lease: string; progress: null }>(resolve => { resolveBeginA = resolve })
      }
      return Promise.resolve({ ok: true as const, lease: 'lease-b', progress: null })
    })
    const updatePlayback = vi.fn(async () => ({ ok: true }))
    const closePlayback = vi.fn(async () => ({ ok: true }))
    Object.assign(window.electronAPI, {
      readPlayback: vi.fn(async () => ({ ok: true, progress: null })),
      beginPlayback,
      updatePlayback,
      closePlayback,
    })

    const requestA = wrapper.vm.playAudio({ ...track, id: 'track-a', filePath: '/a.wav' })
    await readyBoth()
    const media = wrapper.get('audio').element as HTMLAudioElement
    Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
    media.currentTime = 11
    media.dispatchEvent(new Event('playing'))
    finishPlay()
    await requestA
    await flushPromises()
    expect(beginPlayback).toHaveBeenCalledExactlyOnceWith({ resourceType: 'audio', resourceId: 'track-a' })

    const requestB = wrapper.vm.playAudio({ ...track, id: 'track-b', filePath: '/b.wav' })
    await readyTrackFrom(2)
    media.currentTime = 22
    media.dispatchEvent(new Event('playing'))
    finishPlay()
    await requestB
    await flushPromises()
    expect(beginPlayback).toHaveBeenCalledTimes(1)
    expect(wrapper.vm.currentAudio.id).toBe('track-b')

    resolveBeginA({ ok: true, lease: 'lease-a', progress: null })
    await flushPromises()
    expect(beginPlayback).toHaveBeenCalledTimes(2)
    expect(beginPlayback).toHaveBeenLastCalledWith({ resourceType: 'audio', resourceId: 'track-b' })
    expect(closePlayback).toHaveBeenCalledExactlyOnceWith({ lease: 'lease-a' })
    expect(updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'lease-b', sequence: 1, positionMs: 22_000, durationMs: 120_000, completed: false,
    })
  })

  it('finalizes a queued natural end once, then gives replay a fresh lease', async () => {
    let resolveBeginA!: (value: { ok: true; lease: string; progress: null }) => void
    let trackBBeginCount = 0
    const beginPlayback = vi.fn(({ resourceId }: { resourceType: string; resourceId: string }) => {
      if (resourceId === 'track-a') {
        return new Promise<{ ok: true; lease: string; progress: null }>(resolve => { resolveBeginA = resolve })
      }
      trackBBeginCount += 1
      return Promise.resolve({ ok: true as const, lease: trackBBeginCount === 1 ? 'queued-end-b' : 'replay-b', progress: null })
    })
    const updatePlayback = vi.fn(async () => ({ ok: true }))
    const closePlayback = vi.fn(async () => ({ ok: true }))
    Object.assign(window.electronAPI, {
      readPlayback: vi.fn(async () => ({ ok: true, progress: null })),
      beginPlayback,
      updatePlayback,
      closePlayback,
    })

    const requestA = wrapper.vm.playAudio({ ...track, id: 'track-a', filePath: '/a.wav' })
    await readyBoth()
    const media = wrapper.get('audio').element as HTMLAudioElement
    Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
    media.currentTime = 11
    media.dispatchEvent(new Event('playing'))
    finishPlay()
    await requestA
    await flushPromises()

    const requestB = wrapper.vm.playAudio({ ...track, id: 'track-b', filePath: '/b.wav' })
    await readyTrackFrom(2)
    media.currentTime = 22
    media.dispatchEvent(new Event('playing'))
    finishPlay()
    await requestB
    await flushPromises()
    expect(beginPlayback).toHaveBeenCalledTimes(1)

    await wrapper.vm.onTrackEnded()
    resolveBeginA({ ok: true, lease: 'lease-a', progress: null })
    await flushPromises()
    expect(updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'queued-end-b', sequence: 1, positionMs: 0, durationMs: 120_000, completed: true,
    })
    expect(closePlayback).toHaveBeenCalledTimes(2)
    expect(closePlayback).toHaveBeenCalledWith({ lease: 'lease-a' })
    expect(closePlayback).toHaveBeenCalledWith({ lease: 'queued-end-b' })
    expect(wrapper.vm.playbackProgressSession).toBeNull()

    const replay = wrapper.vm.togglePlayPause()
    finishPlay()
    await replay
    media.currentTime = 7
    media.dispatchEvent(new Event('playing'))
    await flushPromises()
    expect(beginPlayback).toHaveBeenCalledTimes(3)
    expect(beginPlayback).toHaveBeenLastCalledWith({ resourceType: 'audio', resourceId: 'track-b' })
    expect(updatePlayback).toHaveBeenLastCalledWith({
      lease: 'replay-b', sequence: 1, positionMs: 7_000, durationMs: 120_000, completed: false,
    })
    expect(closePlayback).toHaveBeenCalledTimes(2)
  })

  it('closes a queued decoder error without reset writes, then gives replay a fresh lease', async () => {
    let resolveBeginA!: (value: { ok: true; lease: string; progress: null }) => void
    let trackBBeginCount = 0
    const beginPlayback = vi.fn(({ resourceId }: { resourceType: string; resourceId: string }) => {
      if (resourceId === 'track-a') {
        return new Promise<{ ok: true; lease: string; progress: null }>(resolve => { resolveBeginA = resolve })
      }
      trackBBeginCount += 1
      return Promise.resolve({ ok: true as const, lease: trackBBeginCount === 1 ? 'queued-error-b' : 'replay-error-b', progress: null })
    })
    const updatePlayback = vi.fn(async () => ({ ok: true }))
    const closePlayback = vi.fn(async () => ({ ok: true }))
    Object.assign(window.electronAPI, {
      readPlayback: vi.fn(async () => ({ ok: true, progress: null })),
      beginPlayback,
      updatePlayback,
      closePlayback,
    })

    const requestA = wrapper.vm.playAudio({ ...track, id: 'track-a', filePath: '/a.wav' })
    await readyBoth()
    const media = wrapper.get('audio').element as HTMLAudioElement
    Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
    media.currentTime = 11
    media.dispatchEvent(new Event('playing'))
    finishPlay()
    await requestA
    await flushPromises()

    const requestB = wrapper.vm.playAudio({ ...track, id: 'track-b', filePath: '/b.wav' })
    await readyTrackFrom(2)
    media.currentTime = 22
    media.dispatchEvent(new Event('playing'))
    finishPlay()
    await requestB
    await flushPromises()
    expect(beginPlayback).toHaveBeenCalledTimes(1)

    media.currentTime = 0
    Object.defineProperty(media, 'error', { configurable: true, value: { code: 3 } })
    wrapper.vm.onAudioError(new Event('error'))
    resolveBeginA({ ok: true, lease: 'lease-a', progress: null })
    await flushPromises()
    expect(updatePlayback).not.toHaveBeenCalled()
    expect(closePlayback).toHaveBeenCalledTimes(2)
    expect(closePlayback).toHaveBeenCalledWith({ lease: 'lease-a' })
    expect(closePlayback).toHaveBeenCalledWith({ lease: 'queued-error-b' })

    Object.defineProperty(media, 'error', { configurable: true, value: null })
    const replay = wrapper.vm.togglePlayPause()
    finishPlay()
    await replay
    media.currentTime = 6
    media.dispatchEvent(new Event('playing'))
    await flushPromises()
    expect(beginPlayback).toHaveBeenCalledTimes(3)
    expect(updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'replay-error-b', sequence: 1, positionMs: 6_000, durationMs: 120_000, completed: false,
    })
    expect(closePlayback).toHaveBeenCalledTimes(2)
  })

  it('closes an in-flight begin without sampling a decoder-reset cursor', async () => {
    let resolveBegin!: (value: { ok: true; lease: string; progress: null }) => void
    const beginPlayback = vi.fn(() => new Promise<{ ok: true; lease: string; progress: null }>(resolve => { resolveBegin = resolve }))
    const updatePlayback = vi.fn(async () => ({ ok: true }))
    const closePlayback = vi.fn(async () => ({ ok: true }))
    Object.assign(window.electronAPI, {
      readPlayback: vi.fn(async () => ({ ok: true, progress: null })),
      beginPlayback,
      updatePlayback,
      closePlayback,
    })
    const request = wrapper.vm.playAudio({ ...track, id: 'late-error-audio' })
    await readyBoth()
    const media = wrapper.get('audio').element as HTMLAudioElement
    Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
    media.currentTime = 50
    media.dispatchEvent(new Event('playing'))
    finishPlay()
    await request
    await flushPromises()
    expect(beginPlayback).toHaveBeenCalledExactlyOnceWith({ resourceType: 'audio', resourceId: 'late-error-audio' })

    media.currentTime = 0
    Object.defineProperty(media, 'error', { configurable: true, value: { code: 3 } })
    wrapper.vm.onAudioError(new Event('error'))
    resolveBegin({ ok: true, lease: 'late-error-lease', progress: null })
    await flushPromises()

    expect(updatePlayback).not.toHaveBeenCalled()
    expect(closePlayback).toHaveBeenCalledExactlyOnceWith({ lease: 'late-error-lease' })
    expect(wrapper.vm.playbackProgressSession).toBeNull()
  })

  it('records one completed checkpoint and closes an in-flight begin after natural end', async () => {
    let resolveBegin!: (value: { ok: true; lease: string; progress: null }) => void
    const beginPlayback = vi.fn()
      .mockImplementationOnce(() => new Promise<{ ok: true; lease: string; progress: null }>(resolve => { resolveBegin = resolve }))
      .mockResolvedValueOnce({ ok: true, lease: 'late-replay-lease', progress: null })
    const updatePlayback = vi.fn(async () => ({ ok: true }))
    const closePlayback = vi.fn(async () => ({ ok: true }))
    Object.assign(window.electronAPI, {
      readPlayback: vi.fn(async () => ({ ok: true, progress: null })),
      beginPlayback,
      updatePlayback,
      closePlayback,
    })
    const request = wrapper.vm.playAudio({ ...track, id: 'late-ended-audio' })
    await readyBoth()
    const media = wrapper.get('audio').element as HTMLAudioElement
    Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
    media.currentTime = 120
    media.dispatchEvent(new Event('playing'))
    finishPlay()
    await request
    await flushPromises()
    expect(beginPlayback).toHaveBeenCalledExactlyOnceWith({ resourceType: 'audio', resourceId: 'late-ended-audio' })

    await wrapper.vm.onTrackEnded()
    resolveBegin({ ok: true, lease: 'late-ended-lease', progress: null })
    await flushPromises()

    expect(updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'late-ended-lease', sequence: 1, positionMs: 0, durationMs: 120_000, completed: true,
    })
    expect(closePlayback).toHaveBeenCalledExactlyOnceWith({ lease: 'late-ended-lease' })
    expect(wrapper.vm.playbackProgressSession).toBeNull()

    const replay = wrapper.vm.togglePlayPause()
    media.currentTime = 9
    finishPlay()
    await replay
    media.dispatchEvent(new Event('playing'))
    await flushPromises()
    expect(beginPlayback).toHaveBeenCalledTimes(2)
    expect(beginPlayback).toHaveBeenLastCalledWith({ resourceType: 'audio', resourceId: 'late-ended-audio' })
    expect(updatePlayback).toHaveBeenLastCalledWith({
      lease: 'late-replay-lease', sequence: 1, positionMs: 9_000, durationMs: 120_000, completed: false,
    })
    expect(closePlayback).toHaveBeenCalledTimes(1)
  })

  it('starts completed audio progress at the beginning', async () => {
    Object.assign(window.electronAPI, {
      readPlayback: vi.fn(async () => ({
        ok: true,
        progress: { positionMs: 119_000, durationMs: 120_000, completed: true, updatedAtMs: 1 },
      })),
      beginPlayback: vi.fn(async () => ({ ok: true, lease: 'completed-audio', progress: null })),
      updatePlayback: vi.fn(async () => ({ ok: true })),
      closePlayback: vi.fn(async () => ({ ok: true })),
    })
    const request = wrapper.vm.playAudio({ ...track, id: 'completed-audio' })
    await flushPromises()
    loaded[0].dispatchEvent(new Event('canplay'))
    await flushPromises()
    const media = wrapper.get('audio').element as HTMLAudioElement
    Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
    media.dispatchEvent(new Event('canplay'))
    await flushPromises()

    expect(media.currentTime).toBe(0)
    expect(window.electronAPI?.beginPlayback).not.toHaveBeenCalled()
    finishPlay()
    await request
    media.dispatchEvent(new Event('playing'))
    await flushPromises()
    expect(window.electronAPI?.beginPlayback).toHaveBeenCalledExactlyOnceWith({ resourceType: 'audio', resourceId: 'completed-audio' })
    expect(window.electronAPI?.updatePlayback).toHaveBeenCalledWith({
      lease: 'completed-audio', sequence: 1, positionMs: 0, durationMs: 120_000, completed: false,
    })
  })

  it('restores incomplete progress through the final playable second', async () => {
    Object.assign(window.electronAPI, {
      readPlayback: vi.fn(async () => ({
        ok: true,
        progress: { positionMs: 119_500, durationMs: 120_000, completed: false, updatedAtMs: 1 },
      })),
      beginPlayback: vi.fn(async () => ({ ok: true, lease: 'near-end-audio', progress: null })),
    })
    const request = wrapper.vm.playAudio({ ...track, id: 'near-end-audio' })
    await flushPromises()
    loaded[0].dispatchEvent(new Event('canplay'))
    await flushPromises()
    const media = wrapper.get('audio').element as HTMLAudioElement
    Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
    media.dispatchEvent(new Event('canplay'))
    await flushPromises()

    expect(media.currentTime).toBe(119.5)
    expect(window.electronAPI?.beginPlayback).not.toHaveBeenCalled()
    finishPlay()
    await request
    expect(window.electronAPI?.beginPlayback).not.toHaveBeenCalled()
  })

  it('preserves the last valid audio checkpoint when a decoder reset reports zero', async () => {
    const updatePlayback = vi.fn(async () => ({ ok: true }))
    const closePlayback = vi.fn(async () => ({ ok: true }))
    Object.assign(window.electronAPI, {
      readPlayback: vi.fn(async () => ({
        ok: true,
        progress: { positionMs: 50_000, durationMs: 120_000, completed: false, updatedAtMs: 1 },
      })),
      beginPlayback: vi.fn(async () => ({ ok: true, lease: 'decoder-reset-audio', progress: null })),
      updatePlayback,
      closePlayback,
    })
    const request = wrapper.vm.playAudio({ ...track, id: 'decoder-reset-audio' })
    await readyBoth()
    const media = wrapper.get('audio').element as HTMLAudioElement
    Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
    media.currentTime = 50
    finishPlay()
    await request
    media.dispatchEvent(new Event('playing'))
    await flushPromises()
    expect(updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'decoder-reset-audio', sequence: 1, positionMs: 50_000, durationMs: 120_000, completed: false,
    })

    media.currentTime = 0
    Object.defineProperty(media, 'error', { configurable: true, value: { code: 3 } })
    wrapper.vm.onAudioError(new Event('error'))
    await flushPromises()
    expect(updatePlayback).toHaveBeenCalledExactlyOnceWith({
      lease: 'decoder-reset-audio', sequence: 1, positionMs: 50_000, durationMs: 120_000, completed: false,
    })
    expect(closePlayback).toHaveBeenCalledExactlyOnceWith({ lease: 'decoder-reset-audio' })
  })

  it('records an explicit seek back to zero as an incomplete checkpoint', async () => {
    const updatePlayback = vi.fn(async () => ({ ok: true }))
    Object.assign(window.electronAPI, {
      readPlayback: vi.fn(async () => ({
        ok: true,
        progress: { positionMs: 35_000, durationMs: 120_000, completed: false, updatedAtMs: 1 },
      })),
      beginPlayback: vi.fn(async () => ({ ok: true, lease: 'seek-zero-audio', progress: null })),
      updatePlayback,
    })
    const request = wrapper.vm.playAudio({ ...track, id: 'seek-zero-audio' })
    await readyBoth()
    const media = wrapper.get('audio').element as HTMLAudioElement
    Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
    media.currentTime = 35
    finishPlay()
    await request
    media.dispatchEvent(new Event('playing'))
    await flushPromises()

    media.currentTime = 0
    wrapper.vm.saveSeekProgress()
    await flushPromises()
    expect(updatePlayback).toHaveBeenLastCalledWith({
      lease: 'seek-zero-audio', sequence: 2, positionMs: 0, durationMs: 120_000, completed: false,
    })
  })

  it('bounds the audio exit checkpoint wait while leaving its lease open', async () => {
    let releaseUpdate!: () => void
    const updatePlayback = vi.fn(() => new Promise<{ ok: true }>(resolve => { releaseUpdate = () => resolve({ ok: true }) }))
    const closePlayback = vi.fn(async () => ({ ok: true }))
    Object.assign(window.electronAPI, {
      readPlayback: vi.fn(async () => ({ ok: true, progress: null })),
      beginPlayback: vi.fn(async () => ({ ok: true, lease: 'exit-audio', progress: null })),
      updatePlayback,
      closePlayback,
    })
    const request = wrapper.vm.playAudio({ ...track, id: 'exit-audio' })
    await readyBoth()
    const media = wrapper.get('audio').element as HTMLAudioElement
    Object.defineProperty(media, 'duration', { configurable: true, value: 120 })
    media.currentTime = 20
    finishPlay()
    await request
    media.dispatchEvent(new Event('playing'))
    await flushPromises()

    const started = Date.now()
    await expect(wrapper.vm.flushPlaybackProgressForExit(10)).resolves.toBe(false)
    expect(Date.now() - started).toBeLessThan(200)
    expect(closePlayback).not.toHaveBeenCalled()
    releaseUpdate()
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
