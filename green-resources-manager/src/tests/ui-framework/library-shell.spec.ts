import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import LibraryPageFrame from '../../components/library-shell/LibraryPageFrame.vue'
import ResourceCollectionGrid from '../../components/library-shell/ResourceCollectionGrid.vue'
import ResourceContextPanel from '../../components/library-shell/ResourceContextPanel.vue'
import ResourcePackageCardShell from '../../components/library-shell/ResourcePackageCardShell.vue'

describe('LibraryPageFrame', () => {
  it('provides personal-library header, action, search, category, section and detail regions', () => {
    const wrapper = mount(LibraryPageFrame, {
      props: { ariaLabel: 'My library', categoriesLabel: 'Library categories', detailLabel: 'Selected item' },
      slots: {
        header: '<h1>Personal shelf</h1>',
        actions: '<button>Add</button>',
        search: '<label>Search <input /></label>',
        categories: '<button>Games</button>',
        sections: '<section>Recently added</section>',
        default: '<div>Collection body</div>',
        detail: '<div>Item details</div>',
      },
    })

    expect(wrapper.attributes('aria-label')).toBe('My library')
    expect(wrapper.find('.library-page-frame__header').text()).toContain('Personal shelf')
    expect(wrapper.find('.library-page-frame__actions button').text()).toBe('Add')
    expect(wrapper.find('.library-page-frame__search input').exists()).toBe(true)
    expect(wrapper.find('nav.library-page-frame__categories').attributes('aria-label')).toBe('Library categories')
    expect(wrapper.find('.library-page-frame__sections').text()).toContain('Recently added')
    expect(wrapper.find('.library-page-frame__main').text()).toContain('Collection body')
    expect(wrapper.find('aside.library-page-frame__detail').attributes('aria-label')).toBe('Selected item')
  })

  it('does not reserve an empty detail column when the detail slot is absent', () => {
    const wrapper = mount(LibraryPageFrame, { slots: { default: 'Shelf' } })
    expect(wrapper.find('.library-page-frame__body--with-detail').exists()).toBe(false)
    expect(wrapper.find('aside').exists()).toBe(false)
  })
})

describe('ResourceCollectionGrid', () => {
  const items = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }]

  it.each(['grid', 'list'] as const)('renders item slots in %s mode', (viewMode) => {
    const wrapper = mount(ResourceCollectionGrid as any, {
      props: { items, itemKey: 'id', viewMode },
      slots: {
        item: ({ item, index, viewMode: slotMode }: any) => h('article', `${index}:${item.name}:${slotMode}`),
      },
    })

    const list = wrapper.find('[role="list"]')
    expect(list.attributes('data-view-mode')).toBe(viewMode)
    expect(list.classes()).toContain(`resource-collection__items--${viewMode}`)
    expect(wrapper.findAll('[role="listitem"]')).toHaveLength(2)
    expect(wrapper.text()).toContain(`0:Alpha:${viewMode}`)
  })

  it.each(['loading', 'empty', 'error'] as const)('supports the %s state slot', (state) => {
    const wrapper = mount(ResourceCollectionGrid as any, {
      props: { state, items },
      slots: { [state]: `<div data-state="${state}">Custom ${state}</div>` },
    })
    expect(wrapper.find(`[data-state="${state}"]`).text()).toBe(`Custom ${state}`)
    expect(wrapper.find('[role="list"]').exists()).toBe(false)
  })

  it('uses AppStateBlock fallbacks and emits retry from the error action', async () => {
    const wrapper = mount(ResourceCollectionGrid as any, {
      props: { state: 'error', items, errorTitle: 'Library unavailable', retryLabel: 'Try again' },
    })
    expect(wrapper.find('.app-state-block--error').text()).toContain('Library unavailable')
    await wrapper.find('.app-state-block__action').trigger('click')
    expect(wrapper.emitted('retry')).toHaveLength(1)
  })

  it('treats an empty ready collection as empty', () => {
    const wrapper = mount(ResourceCollectionGrid as any, { props: { items: [], emptyTitle: 'Empty shelf' } })
    expect(wrapper.find('.app-state-block--empty').text()).toContain('Empty shelf')
  })
})

describe('ResourceContextPanel', () => {
  it('renders a detail shell with independent header, actions, content and footer slots', () => {
    const wrapper = mount(ResourceContextPanel, {
      props: { title: 'Selected resource' },
      slots: {
        actions: '<button>Pin</button>',
        default: '<dl><dt>Type</dt><dd>Video</dd></dl>',
        footer: '<button>Open details</button>',
      },
    })
    expect(wrapper.find('h2').text()).toBe('Selected resource')
    expect(wrapper.find('.resource-context-panel__actions').text()).toBe('Pin')
    expect(wrapper.find('.resource-context-panel__content').text()).toContain('Video')
    expect(wrapper.find('.resource-context-panel__footer').text()).toBe('Open details')
  })
})

describe('ResourcePackageCardShell', () => {
  function mountPackage(expanded = false, action = vi.fn()) {
    return mount(ResourcePackageCardShell, {
      props: { title: 'Adventure collection', expanded },
      slots: {
        cover: '<span>Cover</span>',
        summary: '<strong>Adventure package</strong>',
        details: '<div>Three resources</div>',
        actions: defineComponent({ setup: () => () => h('button', { onClick: action }, 'Play explicitly') }),
      },
    })
  }

  it('clicking the card only requests expansion and performs no implicit action', async () => {
    const action = vi.fn()
    const wrapper = mountPackage(false, action)
    await wrapper.find('.resource-package-card__toggle').trigger('click')
    expect(wrapper.emitted('toggle')).toEqual([[true]])
    expect(action).not.toHaveBeenCalled()
    expect(wrapper.emitted()).not.toHaveProperty('play')
    expect(wrapper.emitted()).not.toHaveProperty('launch')
  })

  it.each(['enter', 'space'])('supports %s keyboard expansion', async (key) => {
    const wrapper = mountPackage(false)
    const toggle = wrapper.find('.resource-package-card__toggle')
    expect(toggle.attributes('role')).toBe('button')
    expect(toggle.attributes('tabindex')).toBe('0')
    await toggle.trigger(`keydown.${key}`)
    expect(wrapper.emitted('toggle')).toEqual([[true]])
  })

  it('renders details only from the controlled expanded prop', async () => {
    const wrapper = mountPackage(false)
    expect(wrapper.find('.resource-package-card__details').exists()).toBe(false)
    await wrapper.setProps({ expanded: true })
    expect(wrapper.find('.resource-package-card__details').text()).toBe('Three resources')
    expect(wrapper.find('.resource-package-card__toggle').attributes('aria-expanded')).toBe('true')
    await wrapper.find('.resource-package-card__toggle').trigger('click')
    const toggleEvents = wrapper.emitted('toggle') ?? []
    expect(toggleEvents[toggleEvents.length - 1]).toEqual([false])
  })

  it('keeps explicit actions independent from card expansion', async () => {
    const action = vi.fn()
    const wrapper = mountPackage(false, action)
    await wrapper.find('.resource-package-card__actions button').trigger('click')
    expect(action).toHaveBeenCalledTimes(1)
    expect(wrapper.emitted('toggle')).toBeUndefined()
  })
})
