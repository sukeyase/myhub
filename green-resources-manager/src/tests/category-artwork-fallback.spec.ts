import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { existsSync } from 'node:fs'
vi.mock('../composables/themeAssets/useThemeAssets', async () => {
  const { ref } = await import('vue')
  const theme = ref('a')
  return { useThemePack: () => theme }
})
import { useThemePack } from '../composables/themeAssets/useThemeAssets'
import CategoryArtwork from '../components/category/center/CategoryArtwork.vue'
import { resolveCategoryCardArtwork } from '../utils/categoryCardArtwork'
const theme = useThemePack() as unknown as { value: string }
afterEach(() => { theme.value = 'a'; document.documentElement.classList.remove('dark') })
const canonical = [
  ['a', 'game', 'game-v5.png'],
  ['a', 'novel', 'novel-v5.png'],
  ['a', 'video', 'video-v5.png'],
  ['a', 'single-image', 'single-image-v5.png'],
  ['b', 'game', 'game-v5.png'],
  ['b', 'novel', 'novel-v5.png'],
  ['b', 'video', 'video-v5.png'],
  ['b', 'single-image', 'single-image-v5.png'],
  ['d', 'game', 'game-v3.png'], ['d', 'video', 'video-v3.png'],
  ['d', 'novel', 'novel-v3.png'], ['d', 'single-image', 'single-image-v3.png'],
]
describe('illustrated category artwork without solid resource-cover tiles', () => {
  it.each(canonical)('retains canonical %s %s artwork', (pack, type, file) => {
    const path = `themes/${pack}/category-art/${file}`
    expect(resolveCategoryCardArtwork(type, pack, { matchedOnly: true })).toBe(path)
    expect(existsSync(`public/${path}`)).toBe(true)
    theme.value = pack
    const w = mount(CategoryArtwork, { props: { type, icon: type } })
    expect(w.get('img').attributes('src')).toBe(path)
    expect(w.get('img').attributes('loading')).toBe('lazy')
    w.unmount()
  })
  for (const pack of ['a', 'b', 'd']) for (const dark of [false, true]) {
    it(`${pack} ${dark ? 'night' : 'day'} unmatched art uses semantic ink without an image`, () => {
      theme.value = pack
      document.documentElement.classList.toggle('dark', dark)
      const w = mount(CategoryArtwork, { props: { type: 'websites', icon: 'website' } })
      expect(w.find('img').exists()).toBe(false)
      expect(w.get('svg').attributes()).toMatchObject({ 'data-icon-key': 'website', stroke: 'currentColor', fill: 'none' })
      expect(resolveCategoryCardArtwork('websites', pack, { matchedOnly: true })).toBeNull()
      // Existing non-card callers keep their explicit resource-cover fallback contract.
      expect(resolveCategoryCardArtwork('websites', pack)).toContain('/covers/')
      w.unmount()
    })
  }
  it('recovers safely from image failure and reactive category changes', async () => {
    const w = mount(CategoryArtwork, { props: { type: 'games', icon: 'game' } })
    await w.get('img').trigger('error')
    expect(w.get('svg').attributes('data-icon-key')).toBe('game')
    await w.setProps({ type: 'websites', icon: 'website' })
    expect(w.find('img').exists()).toBe(false)
    await w.setProps({ type: 'novels', icon: 'novel' })
    await nextTick()
    expect(w.get('img').attributes('src')).toContain('novel-v5.png')
    w.unmount()
  })
})
