import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emitRendererEvent } from '../services/rendererEventBus'
import GlobalAudioPlayer from '../components/GlobalAudioPlayer.vue'

vi.mock('../utils/achievementUtils', () => ({ unlockAchievement: vi.fn() }))

const first = { id: 'a', name: 'A', filePath: 'C:/fixture/a.mp3' }
const second = { id: 'b', name: 'B', filePath: 'C:/fixture/b.mp3' }

async function player() {
  const wrapper = mount(GlobalAudioPlayer, { attachTo: document.body })
  await wrapper.setData({ playlist: [first, second], currentAudio: first, currentIndex: 0, duration: 100 })
  return wrapper
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.removeItem('audio-player-playback-rate')
})

describe('audio playback options', () => {
  it('seeks from a timed line, marks the current line and restores focus on Escape', async () => {
    const wrapper = await player()
    try {
      const toggle = wrapper.get<HTMLButtonElement>('.audio-options-btn')
      await toggle.trigger('click')
      await wrapper.setData({ lyrics: [{ time: 5, text: 'First' }, { time: 15, text: '<b>Second</b>' }] })
      const row = wrapper.findAll('.audio-lyrics button')[1]
      await row.trigger('click')
      expect(wrapper.get('audio').element.currentTime).toBe(15)
      expect(row.attributes('aria-current')).toBe('true')
      expect(row.text()).toBe('<b>Second</b>')
      await row.trigger('keydown', { key: 'Escape' })
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(toggle.element)
    } finally { wrapper.unmount() }
  })

  it.each([false, true])('centers active lines within the lyric list (reduced motion: %s)', async reducedMotion => {
    const wrapper = await player()
    try {
      vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: reducedMotion })))
      await wrapper.setData({ currentAudio: { ...first, artist: 'Test Artist', coverPath: 'C:/fixture/cover.jpg' } })
      await wrapper.get('.audio-options-btn').trigger('click')
      const fallback = wrapper.get('.audio-lyrics-empty')
      expect(fallback.text()).toContain('Test Artist')
      expect(fallback.get('img').attributes('src')).toContain('cover.jpg')
      await wrapper.setData({ lyrics: [{ time: 5, text: 'First' }, { time: 15, text: 'Second' }] })
      expect(wrapper.find('.audio-lyrics-empty').exists()).toBe(false)
      const list = wrapper.get<HTMLElement>('.audio-lyrics').element
      const scroll = vi.spyOn(list, 'scrollTo').mockImplementation(() => {})
      list.scrollTop = 200
      vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: 100, height: 100 } as DOMRect)
      vi.spyOn(wrapper.findAll('.audio-lyrics button')[1].element, 'getBoundingClientRect')
        .mockReturnValue({ top: 125, height: 20 } as DOMRect)
      await wrapper.setData({ currentTime: 15 })
      await flushPromises()
      expect(scroll).toHaveBeenCalledWith({ top: 185, behavior: reducedMotion ? 'instant' : 'smooth' })
    } finally { wrapper.unmount() }
  })

  it('requests lyrics after the accepted checkpoint and discards a response after a track switch', async () => {
    const wrapper = await player()
    try {
      let resolveLyrics: (result: unknown) => void = () => {}
      const readAudioSidecar = vi.fn(() => new Promise(resolve => { resolveLyrics = resolve }))
      vi.stubGlobal('electronAPI', { readAudioSidecar })
      await wrapper.get('.audio-options-btn').trigger('click')
      expect(readAudioSidecar).not.toHaveBeenCalled()
      const media = wrapper.get('audio').element
      media.src = 'file:///C:/fixture/a.mp3'
      const owner = { generation: 1, source: media.src, resourceId: first.id, filePath: first.filePath }
      let checkpoint: () => void = () => {}
      const tail = new Promise<void>(resolve => { checkpoint = resolve })
      await wrapper.setData({
        playbackProgressOwner: owner,
        playbackProgressSession: { ownerGeneration: 1, resourceId: first.id, lease: 'first', tail },
      })
      void wrapper.vm.loadAudioLyrics()
      expect(readAudioSidecar).not.toHaveBeenCalled()
      checkpoint()
      await flushPromises()
      expect(readAudioSidecar).toHaveBeenCalledExactlyOnceWith('first')
      await wrapper.setData({ currentAudio: second, playbackProgressSession: null, playbackProgressOwner: null, lyricSession: null })
      resolveLyrics({ status: 'ready', rows: [{ time: 0, text: 'old words' }] })
      await flushPromises()
      expect(wrapper.text()).not.toContain('old words')
    } finally { wrapper.unmount() }
  })

  it('persists speed and fades to a timed pause, restoring the latest volume', async () => {
    const wrapper = await player()
    try {
      vi.useFakeTimers()
      await wrapper.get('.audio-options-btn').trigger('click')
      const controls = wrapper.findAll('select')
      const media = wrapper.get('audio').element
      const pause = vi.spyOn(media, 'pause').mockImplementation(() => {})
      await controls[0].setValue('1.5')
      expect(media.playbackRate).toBe(1.5)
      expect(localStorage.getItem('audio-player-playback-rate')).toBe('1.5')
      await controls[1].setValue('15')
      await vi.advanceTimersByTimeAsync(15 * 60000 - 1500)
      expect(media.volume).toBeGreaterThan(0)
      expect(media.volume).toBeLessThan(0.7)
      await wrapper.get('input[aria-label="音量"]').setValue('0.31')
      await vi.advanceTimersByTimeAsync(1500)
      expect(pause).toHaveBeenCalledOnce()
      expect(media.volume).toBe(0.31)
      expect(wrapper.vm.sleepMode).toBe('')
    } finally { wrapper.unmount() }
  })

  it.each(['one', 'all'])('stops at the end when repeat is %s', async repeatMode => {
    const wrapper = await player()
    try {
      const media = wrapper.get('audio').element
      const pause = vi.spyOn(media, 'pause').mockImplementation(() => {})
      const replay = vi.spyOn(media, 'play').mockResolvedValue(undefined)
      const next = vi.spyOn(wrapper.vm, 'nextTrack').mockResolvedValue(undefined)
      await wrapper.setData({ repeatMode, isPlaying: true })
      wrapper.vm.setSleepTimer({ target: { value: 'track' } })
      await wrapper.vm.onTrackEnded()
      expect(replay).not.toHaveBeenCalled()
      expect(next).not.toHaveBeenCalled()
      expect(pause).toHaveBeenCalledOnce()
      expect(wrapper.vm.isPlaying).toBe(false)
      expect(wrapper.vm.sleepMode).toBe('')
    } finally { wrapper.unmount() }
  })

  it('revokes a prepared track still waiting for metadata when finish-current sleep stops', async () => {
    const wrapper = await player()
    try {
      let finishProbe: () => void = () => {}
      vi.spyOn(wrapper.vm, 'getAudioUrl').mockResolvedValue('file:///C:/fixture/b.mp3')
      const probe = vi.spyOn(wrapper.vm, 'waitForMediaReady').mockImplementation(() => new Promise<void>(resolve => {
        finishProbe = resolve
      }))
      const commit = vi.spyOn(wrapper.vm, 'commitAudioSource')
      const pending = wrapper.vm.playResolvedPath(second, 1, second.filePath)
      await flushPromises()
      expect(probe).toHaveBeenCalledOnce()
      wrapper.vm.setSleepTimer({ target: { value: 'track' } })
      await wrapper.vm.onTrackEnded()
      finishProbe()
      expect(await pending).toBe(false)
      expect(commit).not.toHaveBeenCalled()
      expect(wrapper.vm.currentAudio.id).toBe(first.id)
    } finally { wrapper.unmount() }
  })

  it('blocks a queued ended event after clock sleep and allows a manual restart', async () => {
    const wrapper = await player()
    try {
      vi.useFakeTimers()
      const media = wrapper.get('audio').element
      media.src = 'file:///C:/fixture/a.mp3'
      vi.spyOn(media, 'pause').mockImplementation(() => {})
      const play = vi.spyOn(media, 'play').mockResolvedValue(undefined)
      const ended = vi.spyOn(media, 'ended', 'get').mockReturnValue(true)
      await wrapper.setData({ repeatMode: 'one', isPlaying: true })
      wrapper.vm.setSleepTimer({ target: { value: '15' } })
      await vi.advanceTimersByTimeAsync(15 * 60000)
      expect(wrapper.vm.sleepMode).toBe('')
      await wrapper.vm.onTrackEnded({ isTrusted: true })
      expect(play).not.toHaveBeenCalled()
      expect(wrapper.vm.isPlaying).toBe(false)

      await wrapper.vm.togglePlayPause()
      expect(play).toHaveBeenCalledOnce()
      vi.spyOn(media, 'paused', 'get').mockReturnValue(false)
      ended.mockReturnValue(false)
      await wrapper.get('audio').trigger('playing')
      await wrapper.vm.onTrackEnded({ isTrusted: true })
      expect(play).toHaveBeenCalledOnce()
      expect(wrapper.vm.isPlaying).toBe(true)
      ended.mockReturnValue(true)
      await wrapper.vm.onTrackEnded({ isTrusted: true })
      expect(play).toHaveBeenCalledTimes(2)
    } finally { wrapper.unmount() }
  })

  it('gives manual art precedence and disables automatic art when disguise is enabled', async () => {
    const wrapper = await player()
    try {
      expect(wrapper.vm.coverProps(first)).toMatchObject({ manualCover: false, autoPreviewEnabled: true })
      expect(wrapper.vm.coverProps({ ...first, coverPath: 'C:/fixture/cover.jpg' })).toMatchObject({ manualCover: true })
      emitRendererEvent('disguise-mode-changed', { enabled: true })
      expect(wrapper.vm.coverProps(first)).toMatchObject({ autoPreviewEnabled: false })
    } finally { wrapper.unmount() }
  })
})
