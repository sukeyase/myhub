import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import MediaCard from '../components/MediaCard.vue'
import FunCard from '../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../fun-ui/basic/Tag/FunTag.vue'
import i18n from '../locales'
import { ResourceField } from '@resources/base/ResourceField'
import { matchesEditorialCreator } from '../components/media-card/editorialCredit'

const item = {
  id: 'editorial-fixture',
  name: 'An editorial fixture',
  resourceType: 'video',
  actors: new ResourceField({ defaultValue: ['  Ada  ', 'Ｂｅａ'], saveable: false }),
  author: 'Another author',
  duration: 4.2,
  isFavorite: false,
}

describe('masonry editorial media cards', () => {
  it.each([false, true])('isolates creator, favorite and menu actions with aggregate=%s', async aggregateReadOnly => {
    const onMasonryMenu = vi.fn((event: MouseEvent) => event.currentTarget)
    const wrapper = mount(MediaCard, {
      props: {
        item, type: 'video', aggregateReadOnly, resourceLibraryPresentation: true, masonry: true,
        masonryMenuLabel: 'More actions', onMasonryMenu,
      },
      global: { plugins: [createPinia(), i18n], components: { 'fun-card': FunCard, 'fun-tag': FunTag } },
    })
    try {
      expect(wrapper.find('.media-editorial-title').text()).toBe(item.name)
      expect(wrapper.find('.media-editorial-format').text()).toBe('04:12')
      expect(wrapper.find('.resource-library-meta, .aggregate-type-label').exists()).toBe(false)

      const credit = wrapper.get('button.media-editorial-credit')
      expect(credit.text()).toContain('Ada')
      await credit.trigger('click')
      expect(wrapper.emitted('creator-click')).toEqual([[{ field: 'actors', name: 'Ada' }]])

      const heart = wrapper.get('button.media-editorial-heart')
      await heart.trigger('click')
      expect(wrapper.emitted('favorite-toggle')).toEqual([[item]])
      expect(heart.attributes('aria-pressed')).toBe('false')
      expect(heart.find('.app-icon--heart').exists()).toBe(true)
      await wrapper.setProps({ favoritePending: true })
      await heart.trigger('click')
      expect(wrapper.emitted('favorite-toggle')).toHaveLength(1)
      expect(heart.attributes('aria-disabled')).toBe('true')
      await wrapper.setProps({ item: { ...item, isFavorite: true }, favoritePending: false })
      expect(heart.attributes('aria-pressed')).toBe('true')

      const menu = wrapper.get('button.media-editorial-more')
      await menu.trigger('keydown', { key: 'Enter' })
      await menu.trigger('click')
      expect(onMasonryMenu).toHaveReturnedWith(menu.element)
      expect(wrapper.emitted('click')).toBeUndefined()
      expect(wrapper.emitted('contextmenu')).toBeUndefined()
      await wrapper.trigger('keydown', { key: 'Enter' })
      expect(wrapper.emitted('click')).toHaveLength(1)
    } finally {
      wrapper.unmount()
    }
  })

  it.each([false, true])('binds bounded geometry and restores a hydrated cover with aggregate=%s', async aggregateReadOnly => {
    const imageSource = 'data:image/png;base64,iVBORw0KGgo='
    const resource = { ...item, coverPath: imageSource, revision: 1 }
    const props = {
      item: resource, type: 'video', aggregateReadOnly, resourceLibraryPresentation: true,
      masonry: true, coverIdentity: `synthetic-cover-${aggregateReadOnly}`,
    }
    const mountCard = (candidate: typeof resource) => mount(MediaCard, {
      props: { ...props, item: candidate },
      global: { plugins: [createPinia(), i18n], components: { 'fun-card': FunCard, 'fun-tag': FunTag } },
    })
    const loadCover = async (wrapper: ReturnType<typeof mountCard>, width: number, height: number) => {
      const cover = wrapper.get('.media-image > img')
      Object.defineProperties(cover.element, {
        currentSrc: { value: cover.attributes('src'), configurable: true },
        naturalWidth: { value: width, configurable: true },
        naturalHeight: { value: height, configurable: true },
      })
      await cover.trigger('load')
    }
    const ratio = (wrapper: ReturnType<typeof mountCard>) =>
      (wrapper.element as HTMLElement).style.getPropertyValue('--masonry-cover-ratio')
    const first = mountCard(resource)
    try {
      expect(ratio(first)).toBe('1.33')
      await loadCover(first, 200, 50)
      expect(ratio(first)).toBe('1.45')
    } finally {
      first.unmount()
    }

    const hydrated = mountCard({ ...resource })
    try {
      await hydrated.vm.$nextTick()
      expect(ratio(hydrated)).toBe('1.45')
      await hydrated.setProps({ item: { ...resource, storageBinding: { stableId: 'volume-2' } } })
      expect(ratio(hydrated)).toBe('1.33')
      await loadCover(hydrated, 50, 200)
      expect(ratio(hydrated)).toBe('0.72')
      await hydrated.setProps({ item: { ...resource, revision: 2 } })
      expect(ratio(hydrated)).toBe('1.33')
      await loadCover(hydrated, 100, 100)
      expect(ratio(hydrated)).toBe('1')
      await hydrated.setProps({ coverIdentity: `different-card-${aggregateReadOnly}` })
      expect(ratio(hydrated)).toBe('1.33')
      await loadCover(hydrated, 100, 100)
      await hydrated.setProps({ item: { ...resource, coverPath: 'data:image/png;base64,AAAA' } })
      expect(ratio(hydrated)).toBe('1.33')
    } finally {
      hydrated.unmount()
    }
  })

  it('shows a safe embedded avatar, then falls back on image error or unsafe source', async () => {
    const avatar = 'data:image/png;base64,iVBORw0KGgo='
    const withActor = (url: string) => ({ ...item, actors: [{ name: 'Ada', avatar: url }] })
    const wrapper = mount(MediaCard, {
      props: { item: withActor(avatar), type: 'video', resourceLibraryPresentation: true, masonry: true },
      global: { plugins: [createPinia(), i18n], components: { 'fun-card': FunCard, 'fun-tag': FunTag } },
    })
    try {
      const image = wrapper.get('.media-editorial-avatar img')
      expect(image.attributes('src')).toBe(avatar)
      await image.trigger('error')
      expect(wrapper.find('.media-editorial-avatar img').exists()).toBe(false)
      expect(wrapper.get('.media-editorial-avatar').text()).toBe('A')
      await wrapper.setProps({ item: withActor('file://external/share/a.png') })
      expect(wrapper.find('.media-editorial-avatar img').exists()).toBe(false)
      expect(matchesEditorialCreator(withActor(avatar), { field: 'actors', name: 'ADA' })).toBe(true)
      await wrapper.setProps({ item: { ...item, actors: [], author: '' } })
      await wrapper.get('span.media-editorial-credit').trigger('click')
      expect(wrapper.emitted('click')).toHaveLength(1)
      expect(wrapper.emitted('creator-click')).toBeUndefined()
    } finally {
      wrapper.unmount()
    }
  })

  it('matches wrapped creator arrays with normalized exact names', () => {
    expect(matchesEditorialCreator(item, { field: 'actors', name: 'bea' })).toBe(true)
    expect(matchesEditorialCreator(item, { field: 'actors', name: 'Be' })).toBe(false)
    expect(matchesEditorialCreator(item, { field: 'author', name: 'bea' })).toBe(false)
  })
})
