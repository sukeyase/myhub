import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, ref } from 'vue'
import DesktopFrame from '../components/desktop-rebuild/DesktopFrame.vue'
import TabBar from '../components/TabBar.vue'
import AppSidebar from '../components/app-shell/AppSidebar.vue'
import { positionAudioPanel } from '../utils/audioPlayerPosition'
import { activateFocusTrap, isolateBackground, isEffectivelyHidden } from '../utils/modalFocus'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse, compileStyle } from '@vue/compiler-sfc'
import GlobalAudioPlayer from '../components/GlobalAudioPlayer.vue'
import AudioSettings from '../components/settings/AudioSettings.vue'
import i18n from '../locales'
import { emitRendererEvent } from '../services/rendererEventBus'

const loadSettings = vi.hoisted(() => vi.fn())
vi.mock('../utils/SaveManager', () => ({ default: { loadSettings, loadUserProfile: vi.fn().mockResolvedValue({}) } }))
vi.mock('../utils/achievementUtils', () => ({ unlockAchievement: vi.fn() }))
const sidebarProps = { navGroups: [], pluginNavigationItems: [], footerNavItems: [], homeMenuExpanded: true, themeId: 'a', logoIcon: '', appTitle: 'App', appSubtitle: '', version: 'test', sidebarStyle: {}, narrow: false, visible: true }
const track = { id: 'one', name: 'Track one', coverPath: '/covers/a #1.png', filePath: '/a.mp3' }
let wrapper: VueWrapper<any>
let target: HTMLDivElement
beforeEach(async () => {
  loadSettings.mockReset().mockResolvedValue({})
  target = document.createElement('div'); target.id = 'test-mainbar'; document.body.append(target)
  wrapper = mount(GlobalAudioPlayer, { attachTo: document.body, props: { mainbarTarget: '#test-mainbar' } })
  await wrapper.setData({ playlist: [track, { id: 'two', name: 'Track two' }], currentAudio: track, currentIndex: 0, duration: 120 })
  await flushPromises()
})
afterEach(() => { wrapper.unmount(); target.remove(); vi.restoreAllMocks() })
const trigger = () => target.querySelector<HTMLButtonElement>('.compact-player-trigger')!
const panel = () => target.querySelector<HTMLElement>('.compact-audio-panel')!

describe('compact mainbar player', () => {
  it('defaults to a mainbar cover and keeps the mounted media outside the presentation teleport', () => {
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
    expect(trigger().querySelector('img')?.getAttribute('src')).toBe('file:///covers/a%20%231.png')
    expect(panel().style.display).toBe('none')
    expect(target.querySelector('audio')).toBeNull()
    expect(wrapper.findAll('audio')).toHaveLength(1)
  })
  it('opens the controls and queue, then closes by Escape and restores focus', async () => {
    trigger().click(); await nextTick()
    expect(panel().style.display).not.toBe('none')
    expect(panel().getAttribute('role')).toBe('dialog')
    expect(panel().querySelectorAll('.playlist-track')).toHaveLength(2)
    expect(document.activeElement).toBe(panel().querySelector('.compact-panel-header button'))
    panel().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await nextTick()
    expect(trigger().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger())
  })
  it('updates the compact caption after pause and queue completion', async () => {
    await wrapper.setData({ playlist: [track], currentIndex: 0 })
    trigger().click()
    await nextTick()
    const caption = panel().querySelector('.compact-panel-header span')!
    const media = wrapper.get('audio')
    const playing = i18n.global.t('settings.audioPlayer.nowPlaying')

    await media.trigger('playing')
    expect(caption.textContent).toBe(playing)
    await media.trigger('ended')
    expect(wrapper.emitted('playlist-ended')).toHaveLength(1)
    const currentTrack = i18n.global.t('settings.audioPlayer.currentTrack')
    expect(caption.textContent).toBe(currentTrack)

    await media.trigger('playing')
    expect(caption.textContent).toBe(playing)
    await media.trigger('pause')
    expect(caption.textContent).toBe(currentTrack)
  })
  it('dismisses on outside interaction without stealing focus and supports repeated toggles', async () => {
    trigger().click(); await nextTick()
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); await nextTick()
    expect(wrapper.vm.compactOpen).toBe(false)
    for (let index = 0; index < 3; index++) { trigger().click(); await nextTick(); trigger().click(); await nextTick() }
    expect(wrapper.vm.compactOpen).toBe(false)
    trigger().click(); await nextTick()
    const outside = document.createElement('button'); document.body.append(outside); outside.focus(); await nextTick()
    expect(wrapper.vm.compactOpen).toBe(false); expect(document.activeElement).toBe(outside); outside.remove()
  })
  it('changes layout without replacing, pausing or reloading media, or changing queue/time/volume', async () => {
    const media = wrapper.get('audio').element
    const pause = vi.spyOn(media, 'pause'); const load = vi.spyOn(media, 'load')
    media.currentTime = 37; media.volume = .42
    for (const layout of ['bottom', 'mainbar', 'bottom', 'mainbar'] as const) {
      emitRendererEvent('audio-player-layout-changed', layout); await nextTick()
      expect(wrapper.get('audio').element).toBe(media)
      expect(media.currentTime).toBe(37); expect(media.volume).toBe(.42)
      expect(wrapper.vm.playlist).toHaveLength(2); expect(wrapper.vm.currentAudio.id).toBe('one')
    }
    expect(pause).not.toHaveBeenCalled(); expect(load).not.toHaveBeenCalled()
  })
  it('routes track clicks and native seek/volume inputs through the existing methods', async () => {
    const playTrack = vi.spyOn(wrapper.vm, 'playTrack').mockResolvedValue(undefined)
    trigger().click(); await nextTick()
    ;(panel().querySelectorAll('.playlist-track')[1] as HTMLButtonElement).click(); await nextTick()
    expect(playTrack).toHaveBeenCalledWith(1)
    const seek = panel().querySelector<HTMLInputElement>('input[aria-label="播放进度"]')!
    seek.value = '30'; seek.dispatchEvent(new Event('input', { bubbles: true })); await nextTick()
    expect(wrapper.get('audio').element.currentTime).toBe(30)
    const volume = panel().querySelector<HTMLInputElement>('input[aria-label="音量"]')!
    volume.value = '.25'; volume.dispatchEvent(new Event('input', { bubbles: true })); await nextTick()
    expect(wrapper.get('audio').element.volume).toBe(.25)
  })
  it('falls back from a broken cover and restores a different cover on track change', async () => {
    trigger().querySelector('img')!.dispatchEvent(new Event('error')); await nextTick()
    expect(trigger().querySelector('img')).toBeNull()
    await wrapper.setData({ currentAudio: { ...track, coverPath: '/new.png' } })
    expect(trigger().querySelector('img')?.getAttribute('src')).toBe('file:///new.png')
  })
  it('loads a saved bottom preference on mount', async () => {
    wrapper.unmount(); loadSettings.mockResolvedValue({ audioPlayerLayout: 'bottom' })
    wrapper = mount(GlobalAudioPlayer, { attachTo: document.body, props: { mainbarTarget: '#test-mainbar' } }); await flushPromises()
    expect(wrapper.vm.isCompact).toBe(false)
  })
  it('does not overwrite a new choice with a late startup settings read', async () => {
    wrapper.unmount(); let finish!: (settings: any) => void
    loadSettings.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    wrapper = mount(GlobalAudioPlayer, { attachTo: document.body, props: { mainbarTarget: '#test-mainbar' } })
    emitRendererEvent('audio-player-layout-changed', 'bottom')
    finish({ audioPlayerLayout: 'mainbar' }); await flushPromises()
    expect(wrapper.vm.playerLayout).toBe('bottom')
  })
  it('exposes the bottom option through the existing settings event and honors exit lock', async () => {
    const settings = mount(AudioSettings, { props: { settings: {} } })
    try {
      await settings.get('select').setValue('bottom')
      expect(settings.emitted('update:settings')).toEqual([[{ key: 'audioPlayerLayout', value: 'bottom' }]])
      expect(wrapper.vm.isCompact).toBe(false)
      await (settings.vm as any).prepareExit('test-exit'); await nextTick()
      expect(settings.get('fieldset').element.disabled).toBe(true)
      ;(settings.vm as any).updateSetting('audioPlayerLayout', 'mainbar')
      expect(settings.emitted('update:settings')).toHaveLength(1)
    } finally { settings.unmount() }
  })
})


describe('mainbar integration with DesktopFrame layers', () => {
  it('hosts the floating card above workspace content but below modal layers, keeping the engine in main', async () => {
    const frame = mount(DesktopFrame, {
      attachTo: document.body,
      props: { navigationMode: 'docked' },
      slots: {
        titlebar: () => h(TabBar, { tabs: [{ id: 'home', title: 'Home' }], activeTabId: 'home' }),
        navigation: () => h(AppSidebar, sidebarProps),
        default: () => h(GlobalAudioPlayer, { mainbarTarget: '#leftbar-audio-player', overlayTarget: '#integration-audio-overlay' }),
        overlays: () => [h('div', { id: 'integration-audio-overlay' }), h('div', { class: 'test-modal', style: 'position: fixed; z-index: 1000' })]
      }
    })
    try {
      await flushPromises()
      const player = frame.findComponent(GlobalAudioPlayer)
      await player.setData({ currentAudio: track, playlist: [track], currentIndex: 0 })
      const button = frame.get('.compact-player-trigger')
      await button.trigger('click'); await nextTick()
      const card = frame.get('#integration-audio-overlay .compact-audio-panel')
      expect(card.element.closest('.grm-desktop-frame__overlays')).not.toBeNull()
      expect(card.element.closest('.grm-desktop-frame__titlebar')).toBeNull()
      expect(button.element.closest('.grm-desktop-navigation__footer')).not.toBeNull()
      expect(button.element.closest('.grm-desktop-frame__titlebar')).toBeNull()
      expect(player.get('audio').element.closest('.grm-desktop-frame__main')).not.toBeNull()
      expect(document.activeElement).toBe(card.element.querySelector('.compact-panel-header button'))
      await card.trigger('keydown', { key: 'Escape' }); await nextTick()
      expect(document.activeElement).toBe(button.element)
      const media = player.get('audio').element
      const pause = vi.spyOn(media, 'pause'); const load = vi.spyOn(media, 'load')
      for (let index = 0; index < 3; index++) {
        await player.setData({ playerLayout: 'bottom' })
        expect(frame.find('#integration-audio-overlay .compact-audio-panel').exists()).toBe(false)
        expect(frame.find('.grm-desktop-frame__main .player-presentation').exists()).toBe(true)
        await player.setData({ playerLayout: 'mainbar' })
        expect(frame.find('#integration-audio-overlay .compact-audio-panel').exists()).toBe(true)
        expect(player.get('audio').element).toBe(media)
      }
      expect(pause).not.toHaveBeenCalled(); expect(load).not.toHaveBeenCalled()
      const audioCss = readFileSync(resolve(__dirname, '../components/GlobalAudioPlayer.vue'), 'utf8')
      const panelZ = Number(audioCss.match(/\.compact-audio-panel \{[^}]*z-index: (\d+)/)?.[1])
      expect(panelZ).toBeGreaterThan(0); expect(panelZ).toBeLessThan(1000)
      const app = readFileSync(resolve(__dirname, '../App.vue'), 'utf8')
      expect(app).toMatch(/<template #overlays>\s*<div id="mainbar-audio-overlay" \/>/)
      expect(app).toContain('overlay-target="#mainbar-audio-overlay"')
      expect(app).not.toContain('id="mainbar-audio-player"')
      expect(app).toContain('fallback-target="#leftbar-audio-fallback"')
    } finally { frame.unmount() }
  })
})


describe('audio themed card style boundaries', () => {
  it('keeps the settings select shared and confines material rules to their cards', () => {
    for (const path of ['../components/GlobalAudioPlayer.vue', '../components/settings/AudioSettings.vue']) {
      const source = readFileSync(resolve(__dirname, path), 'utf8')
      const descriptor = parse(source).descriptor
      const compiled = compileStyle({ source: descriptor.styles[0].content, filename: path, id: 'audio-card-check', scoped: true })
      expect(compiled.errors).toEqual([])
      expect(compiled.code).not.toMatch(/\[data-theme="[abd]"\]\s*\{/)
      if (path.includes('/settings/')) {
        expect(source).toContain('<SettingSelect')
        expect(compiled.code).toContain('background: var(--surface-card-background, var(--bg-card))')
        expect(compiled.code).toContain('border-radius: var(--radius-lg)')
        expect(source).not.toContain('class="layout-select"')
      } else {
        expect(compiled.code).toContain('background: var(--surface-popover-background')
      }
    }
  })
})


describe('left rail visibility and panel anchoring', () => {
  it('retains one entry and engine across narrow rail, full navigation removal and restoration', async () => {
    const navigationVisible = ref(true)
    const categoriesExpanded = ref(true)
    const Shell = defineComponent({ setup: () => () => h(DesktopFrame, { navigationMode: navigationVisible.value ? 'docked' : 'hidden' }, {
      navigation: () => h(AppSidebar, { ...sidebarProps, homeMenuExpanded: categoriesExpanded.value, narrow: !categoriesExpanded.value }),
      default: () => h(GlobalAudioPlayer, { mainbarTarget: '#leftbar-audio-player', fallbackTarget: '#rail-fallback', mainbarVisible: navigationVisible.value, overlayTarget: '#rail-overlay' }),
      overlays: () => [h('div', { id: 'rail-overlay' }), h('div', { id: 'rail-fallback' })],
    }) })
    const shell = mount(Shell, { attachTo: document.body })
    try {
      await flushPromises()
      const player = shell.findComponent(GlobalAudioPlayer)
      await player.setData({ currentAudio: track, playlist: [track], currentIndex: 0 })
      const media = player.get('audio').element
      const pause = vi.spyOn(media, 'pause'); const load = vi.spyOn(media, 'load')
      const getEntry = () => shell.get('.compact-player-trigger')
      expect(getEntry().element.closest('#leftbar-audio-player')).not.toBeNull()
      categoriesExpanded.value = false; await flushPromises()
      expect(getEntry().element.closest('.grm-desktop-navigation--categories-collapsed')).not.toBeNull()
      for (let index = 0; index < 3; index++) {
        navigationVisible.value = false; await flushPromises()
        expect(getEntry().element.closest('#rail-fallback')).not.toBeNull()
        expect(player.get('.audio-player-engine').attributes('data-edge-dock')).toBe('true')
        expect(shell.findAll('.compact-player-trigger')).toHaveLength(1)
        await getEntry().trigger('click'); await nextTick()
        expect(player.vm.compactOpen).toBe(true)
        navigationVisible.value = true; await flushPromises()
        expect(player.vm.compactOpen).toBe(false)
        expect(getEntry().element.closest('#leftbar-audio-player')).not.toBeNull()
        expect(player.get('.audio-player-engine').attributes('data-edge-dock')).toBeUndefined()
        expect(player.get('audio').element).toBe(media)
      }
      expect(pause).not.toHaveBeenCalled(); expect(load).not.toHaveBeenCalled()
    } finally { shell.unmount() }
  })

  it.each([
    [800, 600, 51, 560], [611, 458, 51, 430], [320, 300, 51, 280], [1178, 780, 51, 690],
  ])('clamps the card beside a left rail at %ix%i', (width, height, right, bottom) => {
    const style = positionAudioPanel({ right, bottom }, { height: 480 }, { width, height })
    const x = parseFloat(style.left); const y = parseFloat(style.top)
    const w = parseFloat(style.width); const maxHeight = parseFloat(style.maxHeight)
    expect(x).toBeGreaterThanOrEqual(12); expect(y).toBeGreaterThanOrEqual(12)
    expect(x + w).toBeLessThanOrEqual(width - 12)
    expect(y + Math.min(480, maxHeight)).toBeLessThanOrEqual(height - 12)
    if (width >= 611) expect(x).toBe(right + 12)
  })
})


describe('overlay-navigation player focus scope', () => {
  it('keeps the floating card usable under the production navigation focus trap without exposing background', async () => {
    const shell = mount(DesktopFrame, {
      attachTo: document.body,
      props: { navigationMode: 'overlay' },
      slots: {
        navigation: () => h(AppSidebar, { ...sidebarProps, footerNavItems: [{ id: 'settings', label: '设置', icon: 'settings', isActive: false }, { id: 'users', label: '用户', icon: 'user', isActive: false }] }),
        default: () => [h('div', { class: 'test-background' }, [h('button', { id: 'background-action' }, 'Background')]), h(GlobalAudioPlayer, { mainbarTarget: '#leftbar-audio-player', overlayTarget: '#mainbar-audio-overlay' })],
        overlays: () => h('div', { id: 'mainbar-audio-overlay' }),
      }
    })
    let cleanup = () => {}
    try {
      await flushPromises()
      const player = shell.findComponent(GlobalAudioPlayer)
      const frame = shell.element as HTMLElement
      const navigation = shell.get('#app-primary-navigation').element as HTMLElement
      const main = shell.get('main.grm-desktop-frame__main').element as HTMLElement
      const restoreFrame = isolateBackground({ modalElement: navigation, root: frame })
      const restoreMain = isolateBackground({ modalElement: navigation, root: main })
      const restoreTrap = activateFocusTrap({ container: navigation, additionalContainers: () => {
        const card = frame.querySelector<HTMLElement>('#mainbar-audio-overlay > #compact-audio-panel')
        return card && !isEffectivelyHidden(card) ? [card] : []
      } })
      cleanup = () => { restoreTrap(); restoreMain(); restoreFrame() }
      expect(shell.get('.test-background').attributes('inert')).toBeDefined()
      const assertEmptyPlayerTraversal = async () => {
        expect(shell.find('.compact-player-trigger').exists()).toBe(false)
        const settings = shell.get<HTMLButtonElement>('[data-view-id="settings"]')
        const users = shell.get<HTMLButtonElement>('[data-view-id="users"]')
        settings.element.focus()
        await settings.trigger('keydown', { key: 'Tab' }); await nextTick()
        expect(document.activeElement).toBe(users.element)
        await users.trigger('keydown', { key: 'Tab', shiftKey: true }); await nextTick()
        expect(document.activeElement).toBe(settings.element)
      }
      await assertEmptyPlayerTraversal()
      const media = player.get('audio').element
      await player.setData({ currentAudio: track, playlist: [track], currentIndex: 0, duration: 120 })
      await shell.get('.compact-player-trigger').trigger('click'); await nextTick()
      const card = shell.get('#compact-audio-panel')
      expect(player.vm.compactOpen).toBe(true)
      expect(document.activeElement).toBe(card.get('.compact-panel-header button').element)
      const seek = card.get<HTMLInputElement>('input[aria-label="播放进度"]')
      seek.element.focus(); await nextTick()
      expect(document.activeElement).toBe(seek.element)
      await seek.setValue('42')
      expect(player.get('audio').element.currentTime).toBe(42)
      await seek.trigger('keydown', { key: 'Tab' }); await nextTick()
      expect(card.element.contains(document.activeElement)).toBe(true)
      expect(player.vm.compactOpen).toBe(true)
      await card.trigger('keydown', { key: 'Escape' }); await nextTick()
      expect(player.vm.compactOpen).toBe(false)
      expect(document.activeElement).toBe(shell.get('.compact-player-trigger').element)
      expect(shell.get('.test-background').attributes('inert')).toBeDefined()
      await shell.get('.compact-player-trigger').trigger('click'); await nextTick()
      await card.get('.compact-panel-header button').trigger('click'); await nextTick()
      expect(player.vm.compactOpen).toBe(false)
      ;(shell.get('#background-action').element as HTMLButtonElement).focus()
      expect(navigation.contains(document.activeElement)).toBe(true)
      player.vm.clearPlaylist(); await nextTick()
      expect(player.get('audio').element).toBe(media)
      await assertEmptyPlayerTraversal()
      cleanup(); cleanup = () => {}
      expect(shell.get('.test-background').attributes('inert')).toBeUndefined()
      const app = readFileSync(resolve(__dirname, '../App.vue'), 'utf8')
      expect(app).toContain('additionalContainers: () => {')
      expect(app).toContain("frame.querySelector<HTMLElement>('#mainbar-audio-overlay > #compact-audio-panel')")
    } finally { cleanup(); shell.unmount() }
  })
})
