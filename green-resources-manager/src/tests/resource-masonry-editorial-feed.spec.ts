import { mount, type VueWrapper } from '@vue/test-utils'
import { h, nextTick, type DefineComponent } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ResourceMasonryFeed from '../components/library-shell/ResourceMasonryFeed.vue'
import ResourceLibraryCollection from '../components/resource-library/ResourceLibraryCollection.vue'
import type { ResourceLibraryCollectionProps } from './helpers/typed-resource-collection-components'

class ObservedSizes {
  static instances: ObservedSizes[]
  readonly elements = new Set<Element>()

  constructor(private readonly callback: ResizeObserverCallback) {
    ObservedSizes.instances.push(this)
  }

  observe(element: Element) { this.elements.add(element) }
  unobserve(element: Element) { this.elements.delete(element) }
  disconnect() { this.elements.clear() }

  publish(target: Element, width = 0) {
    expect(this.elements.has(target)).toBe(true)
    this.callback(
      [{ target, contentRect: { width } } as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    )
  }
}

const resources = [
  { id: 'novel', height: 210 },
  { id: 'video', height: 130 },
  { id: 'audio', height: 130 },
  { id: 'game', height: 150 },
  { id: 'image', height: 200 },
  { id: 'extra', height: 190 },
]

type ResourceFixture = (typeof resources)[number]
type CollectionProps = ResourceLibraryCollectionProps<ResourceFixture>
type FeedProps = Pick<CollectionProps, 'items' | 'itemKey' | 'scale'> & { label?: string }
type MasonryCollectionProps = Omit<CollectionProps, 'viewMode'> & {
  viewMode?: CollectionProps['viewMode'] | 'masonry'
}

// Plain TypeScript resolves Vue files through the ambient shim, which erases their generics.
const FeedForFixture = ResourceMasonryFeed as unknown as DefineComponent<FeedProps>
const CollectionForFixture = ResourceLibraryCollection as unknown as DefineComponent<MasonryCollectionProps>

const wrappers: VueWrapper[] = []

beforeEach(() => {
  ObservedSizes.instances = []
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  vi.stubGlobal('ResizeObserver', ObservedSizes)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { height: Number(this.firstElementChild?.getAttribute('data-height') ?? 0) } as DOMRect
  })
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function mountFeed(items = resources, scale = 100) {
  const wrapper = mount(FeedForFixture, {
    attachTo: document.body,
    props: { items, itemKey: 'id', scale, label: 'Resources' },
    slots: {
      item: ({ item }: { item: ResourceFixture }) => h('button', { 'data-height': item.height }, item.id),
    },
  })
  wrappers.push(wrapper)
  const observer = ObservedSizes.instances[0]
  return { wrapper, observer }
}

function positions(wrapper: VueWrapper) {
  return wrapper.findAll('[role=listitem]').map(({ element }) => {
    const { insetInlineStart, top } = (element as HTMLElement).style
    return [Number.parseFloat(insetInlineStart), Number.parseFloat(top)]
  })
}

async function resize(observer: ObservedSizes, element: Element, width: number) {
  observer.publish(element, width)
  vi.advanceTimersToNextFrame()
  await nextTick()
  await nextTick()
}

describe('editorial resource masonry', () => {
  it('places each item into the shortest leftmost column using measured heights and both gaps', async () => {
    const { wrapper, observer } = mountFeed()
    await resize(observer, wrapper.element, 922) // Four 220px columns.
    expect(wrapper.attributes('role')).toBe('list')
    expect((wrapper.element as HTMLElement).style.maxInlineSize).toBe('1486px')
    expect(wrapper.attributes('aria-label')).toBe('Resources')
    expect(wrapper.findAll('[role=listitem]').map(item => item.text())).toEqual(resources.map(item => item.id))
    expect(positions(wrapper)).toEqual([[0, 0], [234, 0], [468, 0], [702, 0], [234, 146], [468, 146]])
    expect((wrapper.element as HTMLElement).style.height).toBe('346px')
  })

  it.each([[340, 1], [341, 2], [700, 3], [860, 4], [1199, 4], [1200, 5], [1440, 6], [1920, 6]])(
    'uses %i available pixels for %i columns',
    async (width, columns) => {
      const { wrapper, observer } = mountFeed()
      await resize(observer, wrapper.element, width)
      expect((wrapper.element as HTMLElement).style.getPropertyValue('--masonry-columns')).toBe(String(columns))
    },
  )

  it('observes additions, retains focused nodes and recomputes the feed on real card-height changes', async () => {
    const { wrapper, observer } = mountFeed(resources.slice(0, 5))
    await resize(observer, wrapper.element, 922)
    const previous = positions(wrapper)
    const focused = wrapper.findAll('button')[1].element
    focused.focus()

    await wrapper.setProps({ items: resources })
    expect(positions(wrapper).slice(0, 5)).toEqual(previous)
    expect(wrapper.findAll('button')[1].element).toBe(focused)
    expect(document.activeElement).toBe(focused)
    expect(observer.elements.size).toBe(7)

    focused.setAttribute('data-height', '240')
    observer.publish(focused.parentElement!)
    vi.advanceTimersToNextFrame()
    await nextTick()
    expect(positions(wrapper)[4]).toEqual([468, 146])
    expect(positions(wrapper)[5]).toEqual([702, 166])
    expect(document.activeElement).toBe(focused)

    await wrapper.setProps({ items: resources.slice(0, 5), scale: 150 })
    expect(observer.elements.size).toBe(6)
    expect((wrapper.element as HTMLElement).style.getPropertyValue('--masonry-columns')).toBe('3')
  })

  it('coalesces observer deliveries, ignores root height changes, and cancels pending work on unmount', async () => {
    const { wrapper, observer } = mountFeed()
    await resize(observer, wrapper.element, 922)
    const rect = vi.mocked(HTMLElement.prototype.getBoundingClientRect)
    rect.mockClear()

    observer.publish(wrapper.element, 922)
    expect(vi.getTimerCount()).toBe(0)
    const firstCard = wrapper.find('button').element
    firstCard.setAttribute('data-height', '400')
    observer.publish(firstCard.parentElement!)
    observer.publish(firstCard.parentElement!)
    await nextTick()
    expect(rect).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(1)
    expect((wrapper.element as HTMLElement).style.height).toBe('346px')

    vi.advanceTimersToNextFrame()
    await nextTick()
    expect(rect).toHaveBeenCalledTimes(resources.length)
    expect((wrapper.element as HTMLElement).style.height).toBe('400px')

    observer.publish(wrapper.element, 700)
    observer.publish(wrapper.element, 922)
    vi.advanceTimersToNextFrame()
    await nextTick()
    expect((wrapper.element as HTMLElement).style.getPropertyValue('--masonry-columns')).toBe('4')

    observer.publish(firstCard.parentElement!)
    expect(vi.getTimerCount()).toBe(1)
    wrappers.pop()!.unmount()
    expect(vi.getTimerCount()).toBe(0)
    expect(observer.elements.size).toBe(0)
  })

  it('shows folders in a separate list above masonry, with legacy grid and list item contexts', async () => {
    const wrapper = mount(CollectionForFixture, {
      props: { items: resources.slice(0, 1), viewMode: 'masonry', hasVisibleFolders: true },
      slots: {
        supplemental: () => h('div', { role: 'listitem' }, 'folder'),
        item: ({ item, viewMode }: { item: ResourceFixture, viewMode: NonNullable<MasonryCollectionProps['viewMode']> }) => h('button', item.id + ':' + viewMode),
      },
    })
    wrappers.push(wrapper)
    let lists = wrapper.findAll('[role=list]')
    expect(lists.map(list => list.text())).toEqual(['folder', 'novel:masonry'])

    await wrapper.setProps({ viewMode: 'grid' })
    lists = wrapper.findAll('[role=list]')
    expect(lists).toHaveLength(1)
    expect(lists[0].findAll('[role=listitem]').map(item => item.text())).toEqual(['novel:grid', 'folder'])
    expect(ObservedSizes.instances[0].elements.size).toBe(0)

    await wrapper.setProps({ viewMode: 'list' })
    expect(wrapper.findAll('[role=listitem]').map(item => item.text())).toEqual(['novel:list', 'folder'])

    await wrapper.setProps({ viewMode: 'masonry', items: [] })
    expect(wrapper.findAll('[role=list]').map(list => list.text())).toEqual(['folder'])
  })
})
