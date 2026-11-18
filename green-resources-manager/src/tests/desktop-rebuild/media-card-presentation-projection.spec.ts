import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import MediaCard from '../../components/MediaCard.vue'
import FunCard from '../../fun-ui/data-display/Card/FunCard.vue'
import i18n from '../../locales'
import { ResourceField } from '../../configs/resources/base/ResourceField'
import { __resetThemeAssetsForTest } from '../../composables/themeAssets/useThemeAssets'
import {
  formatAddedDate,
  formatCardValue,
  formatLastViewed,
  formatWordCount,
  isArchiveResource,
  isCardFileMissing,
  projectMediaCard,
  readField,
  resolveCardConfig,
  unwrapField,
} from '../../utils/mediaCardPresentation'

const disguise = vi.hoisted(() => ({
  enabled: true,
  getRandomDisguiseText: vi.fn(),
  getRandomDisguiseImage: vi.fn(async (value: string) => value),
  getDisguiseTag: vi.fn(async (value: string) => value),
}))

vi.mock('../../utils/DisguiseManager', () => ({ default: disguise }))
vi.mock('../../utils/disguiseMode', () => ({ isDisguiseModeEnabled: () => disguise.enabled }))

const wrappers: VueWrapper[] = []
const field = <T>(value: T) => new ResourceField({ defaultValue: value, saveable: false })

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

class TitleResource {
  static cardDisplayConfig = { title: 'caption.title' }
  resourceType = field('novel')
  tags = field<string[]>([])
  coverPath = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
  constructor(public id: string, public name: string, public caption: { title: string }) {}
}

function card(item: object, props: Record<string, unknown> = {}) {
  const wrapper = mount(MediaCard, {
    props: { item, type: 'novel', resourceLibraryPresentation: true, ...props },
    global: {
      plugins: [i18n],
      components: { 'fun-card': FunCard },
      stubs: { AppIcon: true, 'fun-tag': true },
    },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return wrapper
}

function unmountCard(wrapper: VueWrapper): void {
  wrapper.unmount()
  const index = wrappers.indexOf(wrapper)
  if (index >= 0) wrappers.splice(index, 1)
}

beforeEach(() => {
  setActivePinia(createPinia())
  disguise.enabled = true
  disguise.getRandomDisguiseText.mockReset()
  disguise.getRandomDisguiseImage.mockReset().mockImplementation(async (value: string) => value)
  disguise.getDisguiseTag.mockReset().mockImplementation(async (value: string) => value)
})

afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  __resetThemeAssetsForTest()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('media card pure presentation boundary', () => {
  it('preserves literal value records while traversing proxied fields and numeric positions', () => {
    const literal = { value: 'literal data', authors: field([{ name: field('Author') }]) }
    const item = reactive({ metadata: field(literal) })
    expect(unwrapField(literal)).toBe(literal)
    expect(readField(item, 'metadata.value')).toBe('literal data')
    expect(readField(item, 'metadata.authors.0.name')).toBe('Author')
    expect(readField(item, 'metadata.authors.1.name')).toBeUndefined()
  })

  it('honors runtime config selection, then own and ancestor config fallback', () => {
    class Ancestor { static cardDisplayConfig = { title: 'ancestor' } }
    class Own extends Ancestor {
      static cardDisplayConfig = { title: 'own' }
      static getCardDisplayConfig() { return null }
    }
    class Inherited extends Ancestor { static getCardDisplayConfig() { return null } }
    class Selected extends Ancestor {
      static getCardDisplayConfig() { return { title: this.name } }
    }
    expect(resolveCardConfig(new Own())?.title).toBe('own')
    expect(resolveCardConfig(new Inherited())?.title).toBe('ancestor')
    expect(resolveCardConfig(new Selected())?.title).toBe('Selected')
    expect(resolveCardConfig({})).toBeNull()
  })

  it('projects ordered stats without mutating session inputs or adding unsupported formatters', () => {
    const render = vi.fn((value: unknown) => `render:${value}`)
    class Resource {
      static cardDisplayConfig = {
        stats: [
          { field: 'playTime', formatter: 'formatPlayTime', render },
          { field: 'lastPlayed', formatter: 'formatLastPlayed', hideWhenEmpty: true, showRunningStatus: true },
          { field: 'empty', formatter: 'formatReadProgress' },
          { field: 'count', formatter: 'formatWatchCount' },
        ],
        specialItems: [{ field: 'actors', isArray: true, maxArrayItems: 2 }],
      }
      resourceType = field('software')
      playTime = field(100)
      empty = 0
      count = 2
      actors = field(['A', 'B', 'C'])
    }
    const item = reactive(new Resource())
    const result = projectMediaCard(item, { playTimeOverride: 0, isRunning: true })
    expect(result.stats.map(stat => stat.field)).toEqual(['playTime', 'lastPlayed', 'count'])
    expect(result.stats[0]?.value).toBe('render:0')
    expect(render).toHaveBeenCalledWith(0, item)
    expect(result.stats[1]?.isRunning).toBe(true)
    expect(result.stats[2]?.value).toBe('2')
    expect(result.specialItems[0]?.value).toBe('A, B等3人')
    expect(item.playTime.value).toBe(100)
    expect(formatCardValue('formatReadProgress', 25)).toBe('25')
  })

  it('keeps the card type and exact false availability rules separate from resource identity', () => {
    expect(isCardFileMissing({ resourceType: 'game', fileExists: null }, false)).toBe(false)
    expect(isCardFileMissing({ resourceType: 'game' }, false)).toBe(true)
    expect(isCardFileMissing({ resourceType: 'game', fileExists: false }, true, 'other')).toBe(false)
    expect(isArchiveResource({ resourceType: 'game', resourcePath: 'bundle.TAR.GZ' })).toBe(true)
    expect(isArchiveResource({ resourceType: 'image', folderPath: 'bundle.7Z' })).toBe(true)
    expect(isArchiveResource({ resourceType: 'software', isArchive: true })).toBe(false)
  })

  it('renders active running status for a structural constructor and an empty unknown formatter', () => {
    const item = {
      id: 'running-empty', name: 'Running fixture', tags: [],
      constructor: {
        cardDisplayConfig: {
          stats: [{ field: 'missing', formatter: 'unimplemented', hideWhenEmpty: true, showRunningStatus: true }],
        },
      },
    }
    const projected = projectMediaCard(item, { isRunning: true })
    expect(projected.stats).toHaveLength(1)
    expect(projected.stats[0]).toMatchObject({ value: '', isRunning: true })
    expect(projectMediaCard(item).stats).toHaveLength(0)

    const wrapper = card(item, { isRunning: true })
    expect(wrapper.get('.running-text').text()).toBe('运行中')
    expect(wrapper.find('.running-icon').exists()).toBe(true)
  })

  it('retains date rounding and access wording at the established boundaries', () => {
    const now = new Date(2026, 10, 18, 12).getTime()
    const texts = { neverAccessed: 'never', justAccessed: 'custom now', yesterdayAccessed: 'custom yesterday', accessAction: '浏览' }
    expect(formatAddedDate(new Date(now).toISOString(), now)).toBe('今天')
    expect(formatAddedDate(new Date(now - 1).toISOString(), now)).toBe('昨天')
    expect(formatAddedDate(new Date(now - 86_400_001).toISOString(), now)).toBe('2天前')
    expect(formatLastViewed(new Date(now).toISOString(), texts, now)).toBe('刚刚浏览')
    expect(formatLastViewed(new Date(now - 86_400_000).toISOString(), texts, now)).toBe('昨天浏览')
    expect(formatWordCount(126_000)).toBe('13 万字')
  })
})

describe('configured title disguise integration', () => {
  it('replaces configured visible and accessible titles once disguise text is cached', async () => {
    const pending = deferred<string>()
    disguise.getRandomDisguiseText.mockReturnValue(pending.promise)
    const wrapper = card(new TitleResource('one', 'Original name', { title: 'Original configured title' }))
    await flushPromises()
    pending.resolve('Disguised title')
    await flushPromises()

    expect(wrapper.get('.media-title').text()).toBe('Disguised title')
    expect(wrapper.get('.media-title > span').attributes('title')).toBe('Disguised title')
    expect(wrapper.get('.media-card').attributes('aria-label')).toBe('Disguised title')
    expect(wrapper.get('.media-title').text()).not.toContain('Original')
  })

  it('does not apply a late old resource result to the next resource title', async () => {
    const first = deferred<string>()
    const second = deferred<string>()
    disguise.getRandomDisguiseText.mockReturnValueOnce(first.promise).mockReturnValue(second.promise)
    const itemA = new TitleResource('A', 'Name A', { title: 'Configured A' })
    const itemB = new TitleResource('B', 'Name B', { title: 'Configured B' })
    const wrapper = card(itemA)
    await flushPromises()
    await wrapper.setProps({ item: itemB })
    await flushPromises()

    first.resolve('Disguised A')
    await flushPromises()
    expect(wrapper.get('.media-title').text()).toBe('Configured B')

    second.resolve('Disguised B')
    await flushPromises()
    expect(wrapper.get('.media-title').text()).toBe('Disguised B')
    await wrapper.setProps({ item: itemA })
    expect(wrapper.get('.media-title').text()).toBe('Disguised A')
  })

  it('coalesces the same key and an invalidated finally cannot remove its replacement', async () => {
    const stale = deferred<string>()
    const current = deferred<string>()
    disguise.getRandomDisguiseText.mockReturnValueOnce(stale.promise).mockReturnValueOnce(current.promise)
    const wrapper = card(new TitleResource('stable-id', 'Original name', { title: 'Configured title' }))
    const vm = wrapper.vm as any
    await flushPromises()

    const staleRequest = vm.pendingDisguiseRequests.get('disguiseTextCache:stable-id')
    expect(disguise.getRandomDisguiseText).toHaveBeenCalledTimes(1)
    void vm.loadDisguiseText('stable-id')
    await flushPromises()
    expect(disguise.getRandomDisguiseText).toHaveBeenCalledTimes(1)

    vm.clearDisguiseCaches()
    const currentLoad = vm.loadDisguiseText('stable-id')
    await flushPromises()
    const currentRequest = vm.pendingDisguiseRequests.get('disguiseTextCache:stable-id')
    expect(currentRequest).toBeDefined()
    expect(currentRequest).not.toBe(staleRequest)
    expect(disguise.getRandomDisguiseText).toHaveBeenCalledTimes(2)

    stale.resolve('stale title')
    await staleRequest
    expect(vm.disguiseTextCache['stable-id']).toBeUndefined()
    expect(vm.pendingDisguiseRequests.get('disguiseTextCache:stable-id')).toBe(currentRequest)
    void vm.loadDisguiseText('stable-id')
    await flushPromises()
    expect(disguise.getRandomDisguiseText).toHaveBeenCalledTimes(2)

    current.resolve('current title')
    await currentLoad
    expect(vm.disguiseTextCache['stable-id']).toBe('current title')
    expect(vm.pendingDisguiseRequests.has('disguiseTextCache:stable-id')).toBe(false)
  })

  it('drops delayed image, text and tag results after unmount', async () => {
    const image = deferred<string>()
    const text = deferred<string>()
    const tag = deferred<string>()
    disguise.getRandomDisguiseImage.mockReturnValueOnce(image.promise)
    disguise.getRandomDisguiseText.mockReturnValueOnce(text.promise)
    disguise.getDisguiseTag.mockReturnValueOnce(tag.promise)
    const item = new TitleResource('unmounted-id', 'Original name', { title: 'Configured title' })
    item.coverPath = ''
    const wrapper = card(item)
    const vm = wrapper.vm as any
    await flushPromises()
    const imageLoad = vm.loadDisguiseImage('C:/owned/cover.png')
    const textLoad = vm.loadDisguiseText('unmounted-id')
    const tagLoad = vm.loadDisguiseTag('Owned Tag')
    await flushPromises()

    const cacheGeneration = vm.disguiseCacheGeneration
    unmountCard(wrapper)
    image.resolve('stale cover')
    text.resolve('stale title')
    tag.resolve('stale tag')
    await Promise.all([imageLoad, textLoad, tagLoad])

    expect(vm.disguiseCacheGeneration).toBeGreaterThan(cacheGeneration)
    expect(vm.disguiseImageCache['C:/owned/cover.png']).toBeUndefined()
    expect(vm.disguiseTextCache['unmounted-id']).toBeUndefined()
    expect(vm.disguiseTagCache['Owned Tag']).toBeUndefined()
    expect(vm.pendingDisguiseRequests.size).toBe(0)
  })

  it('storage mode off/on retires the previous generation while retaining the current result', async () => {
    const stale = deferred<string>()
    const current = deferred<string>()
    disguise.getRandomDisguiseText.mockReturnValueOnce(stale.promise).mockReturnValueOnce(current.promise)
    const wrapper = card(new TitleResource('mode-id', 'Original name', { title: 'Configured title' }))
    const vm = wrapper.vm as any
    await flushPromises()
    expect(disguise.getRandomDisguiseText).toHaveBeenCalledTimes(1)

    disguise.enabled = false
    vm.handleStorageChange({ key: 'butter-manager-settings' })
    expect(vm.disguiseModeState).toBe(false)
    expect(vm.disguiseTextCache).toEqual({})
    disguise.enabled = true
    vm.handleStorageChange({ key: 'butter-manager-settings' })
    expect(vm.disguiseModeState).toBe(true)
    await flushPromises()
    expect(disguise.getRandomDisguiseText).toHaveBeenCalledTimes(2)

    stale.resolve('stale mode title')
    await flushPromises()
    expect(vm.disguiseTextCache['mode-id']).toBeUndefined()
    expect(vm.pendingDisguiseRequests.has('disguiseTextCache:mode-id')).toBe(true)
    current.resolve('current mode title')
    await flushPromises()
    expect(vm.disguiseTextCache['mode-id']).toBe('current mode title')
    unmountCard(wrapper)
  })

  it('aggregate readonly prevents initial and late disguise cache effects until ordinary mode returns', async () => {
    const stale = deferred<string>()
    const current = deferred<string>()
    disguise.getRandomDisguiseText.mockReturnValueOnce(stale.promise).mockReturnValueOnce(current.promise)
    const wrapper = card(
      new TitleResource('aggregate-id', 'Original name', { title: 'Configured title' }),
      { aggregateReadOnly: true },
    )
    const vm = wrapper.vm as any
    await flushPromises()
    expect(disguise.getRandomDisguiseText).not.toHaveBeenCalled()

    await wrapper.setProps({ aggregateReadOnly: false })
    await flushPromises()
    expect(disguise.getRandomDisguiseText).toHaveBeenCalledTimes(1)
    await wrapper.setProps({ aggregateReadOnly: true })
    stale.resolve('late aggregate title')
    await flushPromises()
    expect(vm.disguiseTextCache['aggregate-id']).toBeUndefined()
    expect(disguise.getRandomDisguiseText).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ aggregateReadOnly: false })
    await flushPromises()
    expect(disguise.getRandomDisguiseText).toHaveBeenCalledTimes(2)
    current.resolve('ordinary title')
    await flushPromises()
    expect(vm.disguiseTextCache['aggregate-id']).toBe('ordinary title')
  })
})
