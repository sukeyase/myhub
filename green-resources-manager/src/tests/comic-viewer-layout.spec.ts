import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import ComicViewer from '../components/ComicViewer.vue'
import { Manga } from '../configs/resources/manga'

vi.mock('../composables/themeAssets/useThemeAssets', () => ({
  acquireThemeAssets: () => () => {},
  getThemePack: () => 'a',
}))

describe('comic reader modal presentation', () => {
  it('renders ResourceField names as text outside the page stacking context', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const album = Manga.fromJSON({ id: 'reader-layout', name: '漫画 #1 100%', resourceType: 'manga' })
    const wrapper = mount(ComicViewer, {
      attachTo: host,
      props: { visible: true, album, pages: [] },
      global: { stubs: { 'fun-button': { template: '<button><slot /></button>' }, AppIcon: true } },
    })
    try {
      const overlay = document.body.querySelector('.comic-viewer-overlay')
      expect(overlay).not.toBeNull()
      expect(host.contains(overlay)).toBe(false)
      expect(overlay?.querySelector('.comic-title')?.textContent).toBe('漫画 #1 100%')
      await wrapper.setProps({ album: { name: 'Plain title' } })
      expect(overlay?.querySelector('.comic-title')?.textContent).toBe('Plain title')
      await wrapper.setProps({ visible: false })
      expect(document.body.querySelector('.comic-viewer-overlay')).toBeNull()
    } finally { wrapper.unmount(); host.remove() }
  })
})
