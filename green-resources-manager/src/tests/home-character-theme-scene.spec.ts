import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import CharacterThemeScene from '../components/home/CharacterThemeScene.vue'

describe('CharacterThemeScene', () => {
  it.each(['a', 'b', 'd'] as const)('uses the bundled light and dark crops for theme %s', async (theme) => {
    const scene = mount(CharacterThemeScene, { props: { theme, scheme: 'light' } })
    try {
      expect(scene.element.tagName).toBe('SPAN')
      expect(scene.attributes('aria-hidden')).toBe('true')
      expect(scene.classes()).toContain('character-theme-scene--preview')
      expect(scene.element.style.getPropertyValue('--character-scene-art'))
        .toBe(`url("${new URL(`themes/${theme}/raster/widescreen-hd-light.webp`, document.baseURI).href}")`)

      await scene.setProps({ scheme: 'dark', variant: 'hero' })
      expect(scene.attributes('data-character-scheme')).toBe('dark')
      expect(scene.classes()).toContain('character-theme-scene--hero')
      expect(scene.element.style.getPropertyValue('--character-scene-art'))
        .toBe(`url("${new URL(`themes/${theme}/raster/widescreen-hd-dark.webp`, document.baseURI).href}")`)
    } finally {
      scene.unmount()
    }
  })
})
