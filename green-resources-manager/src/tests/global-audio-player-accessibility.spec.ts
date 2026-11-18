import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import GlobalAudioPlayer from '../components/GlobalAudioPlayer.vue'

vi.mock('../utils/achievementUtils', () => ({ unlockAchievement: vi.fn() }))

const tracks = [
  { id: 'one', name: '第一首', artist: '艺术家', duration: 120 },
  { id: 'two', name: '第二首', duration: 90 },
]
let wrapper: VueWrapper<any>
beforeEach(async () => {
  wrapper = mount(GlobalAudioPlayer, { attachTo: document.body })
  await wrapper.setData({ playlist: [...tracks], currentAudio: tracks[0], currentIndex: 0, duration: 120 })
})
afterEach(() => { wrapper.unmount(); vi.restoreAllMocks() })

describe('GlobalAudioPlayer native accessible controls', () => {
  it('uses a labelled native seek range and applies input to media and visible progress', async () => {
    const seek = wrapper.get<HTMLInputElement>('input[aria-label="播放进度"]')
    expect(seek.attributes('type')).toBe('range')
    expect(seek.attributes('min')).toBe('0')
    expect(seek.attributes('max')).toBe('120')
    expect(seek.attributes('step')).toBe('0.1')
    await seek.setValue('45.5')
    expect(wrapper.vm.currentTime).toBe(45.5)
    expect(wrapper.get('audio').element.currentTime).toBe(45.5)
    expect(seek.attributes('aria-valuetext')).toBe('00:45 / 02:00')
    wrapper.vm.seekTo({ target: { value: 999 } })
    expect(wrapper.vm.currentTime).toBe(120)
    wrapper.vm.seekTo({ target: { value: -9 } })
    expect(wrapper.vm.currentTime).toBe(0)
    wrapper.vm.seekTo({ target: { value: NaN } })
    expect(wrapper.vm.currentTime).toBe(0)
  })

  it.each([0, Infinity, NaN])('disables seeking for invalid/unavailable duration %s', async duration => {
    await wrapper.setData({ duration, currentTime: 0 })
    const seek = wrapper.get<HTMLInputElement>('input[aria-label="播放进度"]')
    expect(seek.element.disabled).toBe(true)
    wrapper.vm.seekTo({ target: { value: 40 } })
    expect(wrapper.vm.currentTime).toBe(0)
  })

  it('uses a labelled volume range that unmutes, bounds values and updates media', async () => {
    await wrapper.setData({ isMuted: true })
    const volume = wrapper.get<HTMLInputElement>('input[aria-label="音量"]')
    expect(volume.attributes('type')).toBe('range')
    expect(volume.element.value).toBe('0')
    expect(volume.attributes('aria-valuetext')).toBe('0%')
    await volume.setValue('0.35')
    expect(wrapper.vm.isMuted).toBe(false)
    expect(wrapper.vm.volume).toBe(0.35)
    expect(wrapper.get('audio').element.volume).toBe(0.35)
    expect(volume.attributes('aria-valuetext')).toBe('35%')
    wrapper.vm.setVolume({ target: { value: 5 } })
    expect(wrapper.vm.volume).toBe(1)
    wrapper.vm.setVolume({ target: { value: -1 } })
    expect(wrapper.vm.volume).toBe(0)
    wrapper.vm.setVolume({ target: { value: NaN } })
    expect(wrapper.vm.volume).toBe(0)
  })

  it('exposes shuffle and each repeat state', async () => {
    const shuffle = wrapper.get('button[aria-label="随机播放"]')
    expect(shuffle.attributes('aria-pressed')).toBe('false')
    await shuffle.trigger('click')
    expect(shuffle.attributes('aria-pressed')).toBe('true')
    await shuffle.trigger('click')
    expect(shuffle.attributes('aria-pressed')).toBe('false')
    for (const [before, after] of [['关闭', '单曲循环'], ['单曲循环', '列表循环'], ['列表循环', '关闭']]) {
      await wrapper.get(`button[aria-label="循环播放：${before}"]`).trigger('click')
      expect(wrapper.find(`button[aria-label="循环播放：${after}"]`).exists()).toBe(true)
    }
  })

  it('provides independent native track and removal buttons without nested interactive controls', async () => {
    await wrapper.get('.playlist-btn').trigger('click')
    const play = vi.spyOn(wrapper.vm, 'playTrack').mockResolvedValue(undefined)
    const buttons = wrapper.findAll('.playlist-track')
    expect(buttons[0].element.tagName).toBe('BUTTON')
    expect(buttons[0].attributes('aria-current')).toBe('true')
    expect(buttons[1].attributes('aria-current')).toBeUndefined()
    expect(wrapper.find('button button').exists()).toBe(false)
    await buttons[1].trigger('click')
    expect(play).toHaveBeenCalledExactlyOnceWith(1)
    play.mockClear()
    await wrapper.findAll('.btn-remove')[1].trigger('click')
    expect(play).not.toHaveBeenCalled()
    expect(wrapper.vm.playlist).toHaveLength(1)
  })

  it('restores focus after closing the playlist with Escape or its close button', async () => {
    const toggle = wrapper.get<HTMLButtonElement>('.playlist-btn')
    for (const closeWithEscape of [true, false]) {
      await toggle.trigger('click')
      expect(toggle.attributes('aria-expanded')).toBe('true')
      expect(toggle.attributes('aria-controls')).toBe(wrapper.get('.playlist-panel').attributes('id'))
      wrapper.get<HTMLButtonElement>('.playlist-track').element.focus()
      if (closeWithEscape) await wrapper.get('.playlist-track').trigger('keydown', { key: 'Escape' })
      else await wrapper.get('.btn-close-playlist').trigger('click')
      expect(wrapper.find('.playlist-panel').exists()).toBe(false)
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(toggle.element)
    }
  })

  it('uses a native restore button and keeps focus through repeated hide/restore cycles', async () => {
    for (let i = 0; i < 2; i++) {
      await wrapper.get('.hide-btn').trigger('click')
      const restore = wrapper.get<HTMLButtonElement>('.show-player-btn')
      expect(restore.element.tagName).toBe('BUTTON')
      expect(restore.attributes('aria-label')).toBe('显示播放器')
      expect(document.activeElement).toBe(restore.element)
      await restore.trigger('click')
      expect(wrapper.find('.show-player-btn').exists()).toBe(false)
      expect(document.activeElement).toBe(wrapper.get('.hide-btn').element)
    }
  })
})
