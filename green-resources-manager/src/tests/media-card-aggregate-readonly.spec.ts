import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import i18n, { setLanguage } from '../locales'
import MediaCard from '../components/MediaCard.vue'
import FunCard from '../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../fun-ui/basic/Tag/FunTag.vue'
import { ResourceField } from '@resources/base/ResourceField.ts'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'
import { getGameScreenshotFolderPath } from '../composables/game/useGameScreenshot'

vi.mock('../composables/game/useGameScreenshot', () => ({
  getGameScreenshotFolderPath: vi.fn(),
}))

type ResourceItem = Record<string, any>

const mounted: VueWrapper[] = []

const CARD_CONFIG = {
  title: 'name',
  subtitle: 'subtitleField',
  extra: 'extraField',
  tags: 'tags',
  maxTags: 4,
  showExeIcon: true,
  badge: { field: 'badgeValue' },
  progress: { field: 'progress', textField: 'progressText' },
  stats: [
    { field: 'readCount', label: '阅读统计' },
    { field: 'runningState', label: '运行状态', showRunningStatus: true },
  ],
  specialItems: [{ field: 'developer', label: '开发者' }],
}

function makeItem(extra: Record<string, unknown> = {}): ResourceItem {
  const item: ResourceItem = {
    id: 'aggregate-fixture-1',
    name: new ResourceField<string>({ defaultValue: 'Pixel Atelier Suite — A complete title', saveable: false }),
    resourceType: 'game',
    coverPath: 'file:///owned-fixture-cover.png',
    resourcePath: 'C:/owned-fixture/PixelAtelier.exe',
    tags: new ResourceField<string[]>({ defaultValue: ['RPG', 'Pixel Art'], saveable: false }),
    fileExists: false,
    isArchive: false,
    isFavorite: true,
    subtitleField: 'DO NOT SHOW — subtitle',
    extraField: 'DO NOT SHOW — metadata',
    description: 'DO NOT SHOW — description',
    badgeValue: 'DO NOT SHOW — badge',
    progress: 73,
    progressText: 'DO NOT SHOW — progress',
    readCount: 14,
    runningState: 'DO NOT SHOW — running',
    developer: 'DO NOT SHOW — developer',
    ...extra,
  }
  class SyntheticResource {
    static getCardDisplayConfig() {
      return CARD_CONFIG
    }
  }
  Object.setPrototypeOf(item, SyntheticResource.prototype)
  return item
}

function mockElectronApi() {
  return {
    getFileIcon: vi.fn().mockResolvedValue({ success: true, icon: 'data:image/png;base64,fixture' }),
    listFiles: vi.fn().mockResolvedValue({ success: true, files: [] }),
    renameFolder: vi.fn().mockResolvedValue({ success: false }),
    listImageFiles: vi.fn().mockResolvedValue({ success: true, files: [] }),
    readFileAsDataUrl: vi.fn().mockResolvedValue(null),
    getFileUrl: vi.fn().mockResolvedValue({ success: false }),
  }
}

function mountCard(props: Record<string, unknown> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(MediaCard, {
    props: { item: makeItem(), type: 'game', scale: 100, ...props },
    global: {
      plugins: [pinia, i18n],
      components: {
        'fun-card': FunCard,
        'fun-tag': FunTag,
      },
    },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return { wrapper, pinia }
}

function unmountCard(wrapper: VueWrapper): void {
  wrapper.unmount()
  const index = mounted.indexOf(wrapper)
  if (index >= 0) mounted.splice(index, 1)
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  document.body.innerHTML = ''
  setLanguage('zh-CN')
  __resetThemeAssetsForTest()
  vi.mocked(getGameScreenshotFolderPath).mockReset()
})

afterEach(() => {
  const cleanupFailures: unknown[] = []
  const cleanup = (action: () => void) => {
    try {
      action()
    } catch (error) {
      cleanupFailures.push(error)
    }
  }

  for (const wrapper of mounted.splice(0)) cleanup(() => wrapper.unmount())
  let pendingOwnedTimerCount = 0
  cleanup(() => {
    pendingOwnedTimerCount = vi.isFakeTimers() ? vi.getTimerCount() : 0
  })
  cleanup(() => vi.useRealTimers())
  cleanup(() => vi.restoreAllMocks())
  cleanup(() => vi.unstubAllGlobals())
  cleanup(() => __resetThemeAssetsForTest())
  cleanup(() => setLanguage('zh-CN'))
  cleanup(() => { document.body.innerHTML = '' })
  cleanup(() => expect(pendingOwnedTimerCount).toBe(0))

  if (cleanupFailures.length > 0) throw cleanupFailures[0]
})

describe('MediaCard 聚合只读入口', () => {
  it('默认关闭时保留旧卡片动作、Tag 展示和非键盘卡片结构', async () => {
    const item = makeItem()
    const { wrapper } = mountCard({ item })
    const card = wrapper.find('.media-card')

    expect(wrapper.props()).toHaveProperty('aggregateReadOnly', false)
    expect(card.attributes('role')).toBeUndefined()
    expect(card.attributes('tabindex')).toBeUndefined()
    expect(wrapper.findAll('.media-tag-clickable')).toHaveLength(0)
    expect(wrapper.findAll('.fun-tag')).toHaveLength(2)
    expect(wrapper.find('.action-button').element.tagName).toBe('DIV')

    await card.trigger('click')
    await wrapper.find('.action-button').trigger('click')
    const contextEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    card.element.dispatchEvent(contextEvent)

    expect(wrapper.emitted('click')).toEqual([[item]])
    expect(wrapper.emitted('action')).toEqual([[item]])
    expect(wrapper.emitted('contextmenu')?.[0]).toEqual([contextEvent, item])
    expect(wrapper.emitted('tag-click')).toBeUndefined()
  })

  it('只显示完整名称、调用方类型文本与真实 Tag，不展示游戏映射或无主状态', async () => {
    const item = makeItem({ isArchive: true })
    const { wrapper } = mountCard({
      item,
      type: 'game',
      aggregateReadOnly: true,
      aggregateTypeLabel: '软件',
      isRunning: true,
      isMultiSelectMode: true,
      isSelected: true,
      groupBadge: 'fixture-group',
    })
    const card = wrapper.find('.media-card')
    const title = wrapper.find('.media-title')

    expect(card.attributes('role')).toBe('group')
    expect(card.attributes('tabindex')).toBe('0')
    expect(card.attributes('aria-label')).toContain('Pixel Atelier Suite')
    expect(title.text()).toBe('Pixel Atelier Suite — A complete title')
    expect(title.find('.media-title-text').attributes('title')).toBe('Pixel Atelier Suite — A complete title')
    expect(wrapper.find('[data-testid="aggregate-type-label"]').text()).toBe('软件')
    expect(wrapper.text()).not.toContain('游戏')

    for (const selector of [
      '.media-overlay',
      '.action-button',
      '.multi-select-checkbox',
      '.group-badge',
      '.favorite-indicator',
      '.media-badge',
      '.top-left-indicators',
      '.folder-indicator',
      '.resource-library-meta',
      '.media-subtitle',
      '.media-tertiary',
      '.media-description',
      '.media-actors',
      '.media-stats',
    ]) {
      expect(wrapper.find(selector).exists(), selector + ' should be absent in aggregate read-only mode').toBe(false)
    }
    expect(wrapper.text()).not.toContain('DO NOT SHOW')
    expect(card.classes()).not.toContain('selected')
    expect(card.classes()).not.toContain('media-card--resource-library-multi-selected')

    await wrapper.setProps({ aggregateTypeLabel: '   ' })
    expect(wrapper.find('[data-testid="aggregate-type-label"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('其他')
  })

  it('鼠标与卡片 Enter/Space 只打开详情；Tag 鼠标/键盘只发 tag-click', async () => {
    const item = makeItem()
    const { wrapper } = mountCard({
      item,
      aggregateReadOnly: true,
      aggregateTypeLabel: '软件',
      isMultiSelectMode: true,
      isSelected: true,
    })
    const card = wrapper.find('.media-card')

    await card.trigger('click')
    await card.trigger('keydown', { key: 'Enter', code: 'Enter' })
    await card.trigger('keydown', { key: ' ', code: 'Space' })

    const tags = wrapper.findAll('.media-tag-clickable')
    expect(tags).toHaveLength(2)
    expect(tags[0].attributes('role')).toBe('button')
    expect(tags[0].attributes('tabindex')).toBe('0')
    await tags[0].trigger('click')
    await tags[0].trigger('keydown', { key: 'Enter', code: 'Enter' })
    await tags[1].trigger('keydown', { key: ' ', code: 'Space' })

    expect(wrapper.emitted('click')).toEqual([[item], [item], [item]])
    expect(wrapper.emitted('tag-click')).toEqual([['RPG'], ['RPG'], ['Pixel Art']])
    expect(wrapper.emitted('toggle-select')).toBeUndefined()
  })

  it('readonly 守住 action、contextmenu、group 和多选事件，并仅沿 isDetailSelected 显示选中态', async () => {
    const { wrapper } = mountCard({
      aggregateReadOnly: true,
      aggregateTypeLabel: '软件',
      isMultiSelectMode: true,
      isSelected: true,
      isDetailSelected: true,
      groupBadge: 'fixture-group',
    })
    const card = wrapper.find('.media-card')
    const contextEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    card.element.dispatchEvent(contextEvent)
    ;(wrapper.vm as any).emitResourceAction(new MouseEvent('click', { bubbles: true }))
    ;(wrapper.vm as any).handleGroupBadgeClick(new MouseEvent('click', { bubbles: true }))

    expect(contextEvent.defaultPrevented).toBe(true)
    expect(wrapper.emitted('contextmenu')).toBeUndefined()
    expect(wrapper.emitted('action')).toBeUndefined()
    expect(wrapper.emitted('group-badge-click')).toBeUndefined()
    expect(wrapper.emitted('toggle-select')).toBeUndefined()
    expect(card.classes()).toContain('media-card--aggregate-readonly-detail-selected')
    expect(card.classes()).not.toContain('media-card--aggregate-readonly-multi-selected')
  })

  it('切换到只读资源库复合模式保留调用方根属性、焦点和详情态，同时禁用写入动作', async () => {
    const item = makeItem()
    const { wrapper } = mountCard({
      item,
      resourceLibraryPresentation: true,
      isDetailSelected: true,
      isMultiSelectMode: true,
      isSelected: true,
      role: 'article',
      tabindex: -1,
      'aria-label': 'Caller title',
    })
    const libraryRoot = wrapper.get('.media-card').element as HTMLElement
    libraryRoot.focus()
    expect(document.activeElement).toBe(libraryRoot)

    await wrapper.setProps({ aggregateReadOnly: true })
    await nextTick()
    const readonlyRoot = wrapper.get('.media-card')
    expect(readonlyRoot.element).not.toBe(libraryRoot)
    expect(document.activeElement).toBe(readonlyRoot.element)
    expect(readonlyRoot.attributes()).toMatchObject({
      role: 'article',
      tabindex: '-1',
      'aria-label': 'Caller title',
      'aria-current': 'true',
    })
    expect(readonlyRoot.classes()).toContain('media-card--resource-library')
    expect(readonlyRoot.classes()).toContain('media-card--aggregate-readonly-detail-selected')
    expect(readonlyRoot.find('.resource-library-action').exists()).toBe(false)
    expect(readonlyRoot.find('.multi-select-checkbox').exists()).toBe(false)

    await readonlyRoot.trigger('click')
    const contextEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    readonlyRoot.element.dispatchEvent(contextEvent)
    expect(wrapper.emitted('click')).toEqual([[item]])
    expect(wrapper.emitted('contextmenu')).toBeUndefined()
    expect(wrapper.emitted('action')).toBeUndefined()
    expect(wrapper.emitted('toggle-select')).toBeUndefined()
  })

  it('readonly 封面沿现有有限回退显示当前资源类型主题占位', async () => {
    const { wrapper } = mountCard({
      aggregateReadOnly: true,
      aggregateTypeLabel: '软件',
      item: makeItem({ coverPath: 'file:///owned-fixture-missing-cover.png' }),
    })
    const image = wrapper.find('.media-image img')

    await image.trigger('error')
    await image.trigger('error')
    await image.trigger('error')

    expect(wrapper.find('.resource-library-cover-fallback').exists()).toBe(true)
    expect(wrapper.find('.resource-library-cover-fallback').attributes('aria-label')).toBeTruthy()
  })

  it('accepts errors from the active detached image and ignores a connected replaced image', async () => {
    const { wrapper } = mountCard({
      resourceLibraryPresentation: true,
      item: makeItem({ id: 'cover-owner-old', coverPath: 'file:///owned-fixture-old-cover.png' }),
    })
    const vm = wrapper.vm as any
    const oldImage = wrapper.get('.media-image img').element as HTMLImageElement
    const oldOwner = vm.$refs.resourceLibraryCardRenderer
    const oldKey = oldOwner.card.coverKey
    oldImage.remove()

    for (let index = 0; index < 3; index += 1) {
      vm.handleImageError({ image: oldImage, key: oldKey, owner: oldOwner })
    }
    await nextTick()
    expect(oldImage.isConnected).toBe(false)
    expect(oldImage.dataset.coverFallbackStep).toBe('end')
    expect(wrapper.find('.resource-library-cover-fallback').exists()).toBe(true)

    const coverFrame = wrapper.get('.media-image').element
    coverFrame.insertBefore(oldImage, coverFrame.firstChild)
    await wrapper.setProps({ item: makeItem({ id: 'cover-owner-new', coverPath: 'file:///owned-fixture-new-cover.png' }) })
    const newOwner = vm.$refs.resourceLibraryCardRenderer
    const currentImage = wrapper.get('.media-image img').element as HTMLImageElement
    document.body.appendChild(oldImage)
    expect(oldImage.isConnected).toBe(true)
    vm.handleImageError({ image: oldImage, key: oldKey, owner: newOwner })
    expect(currentImage.dataset.coverFallbackStep).toBeUndefined()
    expect(vm.resourceLibraryCoverFallbackVisible).toBe(false)
  })

  it('readonly 初始挂载不建运行 store、不启定时器或探测；切换模式会取消旧延迟任务', async () => {
    vi.useFakeTimers()
    const electronApi = mockElectronApi()
    vi.stubGlobal('electronAPI', electronApi)

    const initialReadonly = mountCard({
      aggregateReadOnly: true,
      aggregateTypeLabel: '软件',
      isElectronEnvironment: true,
      isRunning: true,
      item: makeItem({ coverPath: '', resourcePath: 'C:/owned-fixture/PixelAtelier.exe' }),
    })
    expect(initialReadonly.pinia.state.value.gameRunning).toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    expect(getGameScreenshotFolderPath).not.toHaveBeenCalled()
    expect(electronApi.getFileIcon).not.toHaveBeenCalled()
    expect(electronApi.listFiles).not.toHaveBeenCalled()
    expect(electronApi.listImageFiles).not.toHaveBeenCalled()

    unmountCard(initialReadonly.wrapper)
    const legacy = mountCard({
      aggregateReadOnly: false,
      isElectronEnvironment: true,
      isRunning: true,
      item: makeItem({ coverPath: '', resourcePath: 'C:/owned-fixture/PixelAtelier.exe' }),
    })
    expect(legacy.pinia.state.value.gameRunning).toBeDefined()
    expect(vi.getTimerCount()).toBeGreaterThan(0)

    await legacy.wrapper.setProps({ aggregateReadOnly: true })
    expect(legacy.wrapper.vm.sessionUpdateTimer).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    await vi.runAllTimersAsync()

    expect(getGameScreenshotFolderPath).not.toHaveBeenCalled()
    expect(electronApi.getFileIcon).not.toHaveBeenCalled()
    expect(electronApi.listFiles).not.toHaveBeenCalled()
    expect(electronApi.listImageFiles).not.toHaveBeenCalled()
  })

  it('readonly 切换或卸载后，等待中的截图目录回调不再启动后续 IPC', async () => {
    vi.useFakeTimers()
    const electronApi = mockElectronApi()
    vi.stubGlobal('electronAPI', electronApi)
    const folder = deferred<string>()
    vi.mocked(getGameScreenshotFolderPath).mockReturnValue(folder.promise)

    const toggled = mountCard({
      isElectronEnvironment: true,
      item: makeItem({ coverPath: '' }),
    })
    let pendingToggle: Promise<void> | undefined
    try {
      pendingToggle = (toggled.wrapper.vm as any).loadScreenshotAsCover()
      expect(getGameScreenshotFolderPath).toHaveBeenCalledOnce()
      await toggled.wrapper.setProps({ aggregateReadOnly: true })
      folder.resolve('C:/owned-only/screenshots')
      await pendingToggle
      expect(electronApi.listImageFiles).not.toHaveBeenCalled()
    } finally {
      unmountCard(toggled.wrapper)
      folder.resolve('C:/owned-only/screenshots')
      if (pendingToggle) await Promise.allSettled([pendingToggle])
    }

    const folderAfterUnmount = deferred<string>()
    vi.mocked(getGameScreenshotFolderPath).mockReturnValue(folderAfterUnmount.promise)
    const removed = mountCard({
      isElectronEnvironment: true,
      item: makeItem({ coverPath: '' }),
    })
    let pendingUnmount: Promise<void> | undefined
    let removedUnmounted = false
    try {
      pendingUnmount = (removed.wrapper.vm as any).loadScreenshotAsCover()
      unmountCard(removed.wrapper)
      removedUnmounted = true
      folderAfterUnmount.resolve('C:/owned-only/screenshots')
      await pendingUnmount
      expect(electronApi.listImageFiles).not.toHaveBeenCalled()
    } finally {
      if (!removedUnmounted) unmountCard(removed.wrapper)
      folderAfterUnmount.resolve('C:/owned-only/screenshots')
      if (pendingUnmount) await Promise.allSettled([pendingUnmount])
    }
  })

  it('截图目录pending经历false→readonly→false后不再启动listImageFiles', async () => {
    vi.useFakeTimers()
    const electronApi = mockElectronApi()
    vi.stubGlobal('electronAPI', electronApi)
    const folder = deferred<string>()
    vi.mocked(getGameScreenshotFolderPath).mockReturnValue(folder.promise)

    const { wrapper } = mountCard({
      isElectronEnvironment: true,
      item: makeItem({ coverPath: '' }),
    })
    let pending: Promise<void> | undefined
    try {
      pending = (wrapper.vm as any).loadScreenshotAsCover()
      expect(getGameScreenshotFolderPath).toHaveBeenCalledOnce()

      await wrapper.setProps({ aggregateReadOnly: true })
      await wrapper.setProps({ aggregateReadOnly: false })
      folder.resolve('C:/owned-only/screenshots')
      await pending

      expect(electronApi.listImageFiles).not.toHaveBeenCalled()
    } finally {
      unmountCard(wrapper)
      folder.resolve('C:/owned-only/screenshots')
      if (pending) await pending
    }
  })

  it('listImageFiles pending在ABA或卸载后不写入旧截图结果', async () => {
    vi.useFakeTimers()
    const electronApi = mockElectronApi()
    vi.stubGlobal('electronAPI', electronApi)

    for (const invalidation of ['aba', 'unmount'] as const) {
      const listedFiles = deferred<{ success: boolean; files: string[] }>()
      const listCallsBefore = electronApi.listImageFiles.mock.calls.length
      electronApi.listImageFiles.mockReturnValueOnce(listedFiles.promise as never)
      vi.mocked(getGameScreenshotFolderPath).mockReturnValue(
        Promise.resolve('C:/owned-only/screenshots')
      )

      const { wrapper } = mountCard({
        isElectronEnvironment: true,
        item: makeItem({ coverPath: '' }),
      })
      const vm = wrapper.vm as any
      const retainedCover = 'owned-current-mode-cover'
      vm.screenshotCoverPath = retainedCover
      let pending: Promise<void> | undefined
      let unmounted = false
      try {
        pending = vm.loadScreenshotAsCover()
        await Promise.resolve()
        expect(electronApi.listImageFiles).toHaveBeenCalledTimes(listCallsBefore + 1)

        if (invalidation === 'aba') {
          await wrapper.setProps({ aggregateReadOnly: true })
          await wrapper.setProps({ aggregateReadOnly: false })
        } else {
          unmountCard(wrapper)
          unmounted = true
        }

        listedFiles.resolve({ success: true, files: ['stale-screenshot.png'] })
        await pending
        expect(vm.screenshotCoverPath).toBe(retainedCover)
      } finally {
        if (!unmounted) unmountCard(wrapper)
        listedFiles.resolve({ success: true, files: ['stale-screenshot.png'] })
        if (pending) await pending
      }
    }
  })

  it('icon ABA后拒绝旧结果且新operation独占loading；卸载也释放自己的loading', async () => {
    vi.useFakeTimers()
    const electronApi = mockElectronApi()
    vi.stubGlobal('electronAPI', electronApi)
    type IconFixtureWindow = Window & {
      __exeIconCache?: Record<string, string>
      __exeIconLoadingQueue?: Set<string>
    }
    const iconFixtureWindow = window as IconFixtureWindow

    const firstPath = 'C:/owned-fixture/First.exe'
    const unmountedPath = 'C:/owned-fixture/Unmounted.exe'
    const firstIcon = deferred<{ success: boolean; icon: string }>()
    const renewedIcon = deferred<{ success: boolean; icon: string }>()
    const unmountedIcon = deferred<{ success: boolean; icon: string }>()
    electronApi.getFileIcon
      .mockReturnValueOnce(firstIcon.promise as never)
      .mockReturnValueOnce(renewedIcon.promise as never)
      .mockReturnValueOnce(unmountedIcon.promise as never)
    try {
      const cacheKeys = [firstPath, unmountedPath]
      const originalCache = iconFixtureWindow.__exeIconCache
      const originalEntries = cacheKeys.map(key => ({
        key,
        existed: Boolean(originalCache && Object.prototype.hasOwnProperty.call(originalCache, key)),
        value: originalCache?.[key],
      }))
      const clearFixtureCache = () => {
        const cache = iconFixtureWindow.__exeIconCache
        if (!cache) return
        for (const { key } of originalEntries) Reflect.deleteProperty(cache, key)
      }
      const restoreFixtureCache = () => {
        if (!iconFixtureWindow.__exeIconCache && originalCache) iconFixtureWindow.__exeIconCache = originalCache
        const cache = iconFixtureWindow.__exeIconCache
        if (!cache) return
        for (const entry of originalEntries) {
          if (entry.existed) Reflect.set(cache, entry.key, entry.value)
          else Reflect.deleteProperty(cache, entry.key)
        }
      }

      try {
        clearFixtureCache()
        const first = mountCard({
          isElectronEnvironment: true,
          item: makeItem({ resourcePath: firstPath }),
        })
        const firstVm = first.wrapper.vm as any
        let firstLoad: Promise<void> | undefined
        let cancelledWait: Promise<void> | undefined
        let renewedLoad: Promise<void> | undefined
        try {
          firstLoad = firstVm.loadExeIcon()
          expect(electronApi.getFileIcon).toHaveBeenCalledTimes(1)

          await first.wrapper.setProps({ aggregateReadOnly: true })
          await first.wrapper.setProps({ aggregateReadOnly: false })
          cancelledWait = firstVm.loadExeIcon()
          expect(firstVm.exeIconLoading).toBe(true)

          await first.wrapper.setProps({ aggregateReadOnly: true })
          await cancelledWait
          expect(firstVm.exeIconLoading).toBe(false)
          expect(vi.getTimerCount()).toBe(0)

          await first.wrapper.setProps({ aggregateReadOnly: false })
          renewedLoad = firstVm.loadExeIcon()
          expect(firstVm.exeIconLoading).toBe(true)

          firstIcon.resolve({ success: true, icon: 'stale-first-icon' })
          await firstLoad
          expect(firstVm.exeIconCache[firstPath]).toBeUndefined()
          expect(iconFixtureWindow.__exeIconCache?.[firstPath]).toBeUndefined()
          expect(firstVm.exeIconLoaded).toBe(false)
          expect(firstVm.exeIconLoading).toBe(true)

          await vi.advanceTimersByTimeAsync(100)
          expect(electronApi.getFileIcon).toHaveBeenCalledTimes(2)
          expect(firstVm.exeIconLoading).toBe(true)
          renewedIcon.resolve({ success: true, icon: 'current-mode-icon' })
          await renewedLoad
          expect(firstVm.exeIconCache[firstPath]).toBe('current-mode-icon')
          expect(iconFixtureWindow.__exeIconCache?.[firstPath]).toBe('current-mode-icon')
          expect(firstVm.exeIconLoaded).toBe(true)
          expect(firstVm.exeIconLoading).toBe(false)
          expect(iconFixtureWindow.__exeIconLoadingQueue?.has(firstPath)).toBe(false)
        } finally {
          firstIcon.resolve({ success: true, icon: 'stale-first-icon' })
          renewedIcon.resolve({ success: true, icon: 'current-mode-icon' })
          unmountCard(first.wrapper)
          if (firstLoad) await Promise.allSettled([firstLoad])
          if (cancelledWait) await Promise.allSettled([cancelledWait])
          if (renewedLoad) await Promise.allSettled([renewedLoad])
        }

        clearFixtureCache()
        const removed = mountCard({
          isElectronEnvironment: true,
          item: makeItem({ resourcePath: unmountedPath }),
        })
        const removedVm = removed.wrapper.vm as any
        let removedLoad: Promise<void> | undefined
        let alreadyUnmounted = false
        try {
          removedLoad = removedVm.loadExeIcon()
          expect(electronApi.getFileIcon).toHaveBeenCalledTimes(3)
          unmountCard(removed.wrapper)
          alreadyUnmounted = true
          expect(removedVm.exeIconLoading).toBe(false)

          unmountedIcon.resolve({ success: true, icon: 'stale-unmounted-icon' })
          await removedLoad
          expect(removedVm.exeIconCache[unmountedPath]).toBeUndefined()
          expect(iconFixtureWindow.__exeIconCache?.[unmountedPath]).toBeUndefined()
          expect(removedVm.exeIconLoaded).toBe(false)
          expect(removedVm.exeIconLoading).toBe(false)
          expect(iconFixtureWindow.__exeIconLoadingQueue?.has(unmountedPath)).toBe(false)
        } finally {
          unmountedIcon.resolve({ success: true, icon: 'stale-unmounted-icon' })
          if (!alreadyUnmounted) unmountCard(removed.wrapper)
          if (removedLoad) await Promise.allSettled([removedLoad])
        }
      } finally {
        restoreFixtureCache()
      }
    } finally {
      firstIcon.resolve({ success: true, icon: 'stale-first-icon' })
      renewedIcon.resolve({ success: true, icon: 'current-mode-icon' })
      unmountedIcon.resolve({ success: true, icon: 'stale-unmounted-icon' })
    }
  })

  it('stale EXE operation releases only its captured queue and cannot reset newer loading', async () => {
    vi.useFakeTimers()
    const electronApi = mockElectronApi()
    vi.stubGlobal('electronAPI', electronApi)
    type IconFixtureWindow = Window & {
      __exeIconCache?: Record<string, string>
      __exeIconLoadingQueue?: Set<string>
    }
    const iconFixtureWindow = window as IconFixtureWindow
    const path = 'C:/owned-fixture/QueueOwner.exe'
    const previousQueue = iconFixtureWindow.__exeIconLoadingQueue
    const previousCache = iconFixtureWindow.__exeIconCache
    const hadCacheEntry = Boolean(previousCache && Object.prototype.hasOwnProperty.call(previousCache, path))
    const previousCacheEntry = previousCache?.[path]
    const oldQueue = new Set<string>()
    const currentQueue = new Set<string>()
    const oldIcon = deferred<{ success: boolean; icon: string }>()
    const currentIcon = deferred<{ success: boolean; icon: string }>()
    electronApi.getFileIcon
      .mockReturnValueOnce(oldIcon.promise as never)
      .mockReturnValueOnce(currentIcon.promise as never)
    let wrapper: VueWrapper | undefined
    let oldLoad: Promise<void> | undefined
    let currentLoad: Promise<void> | undefined
    try {
      if (previousCache) Reflect.deleteProperty(previousCache, path)
      iconFixtureWindow.__exeIconLoadingQueue = oldQueue
      const mountedCard = mountCard({
        isElectronEnvironment: true,
        item: makeItem({ resourcePath: path }),
      })
      wrapper = mountedCard.wrapper
      const vm = wrapper.vm as any
      oldLoad = vm.loadExeIcon()
      expect(electronApi.getFileIcon).toHaveBeenCalledTimes(1)
      expect(oldQueue.has(path)).toBe(true)

      await wrapper.setProps({ aggregateReadOnly: true })
      await wrapper.setProps({ aggregateReadOnly: false })
      iconFixtureWindow.__exeIconLoadingQueue = currentQueue
      currentLoad = vm.loadExeIcon()
      expect(electronApi.getFileIcon).toHaveBeenCalledTimes(2)
      expect(currentQueue.has(path)).toBe(true)
      expect(vm.exeIconLoading).toBe(true)

      oldIcon.resolve({ success: true, icon: 'stale-queue-icon' })
      await oldLoad
      expect(vm.exeIconCache[path]).toBeUndefined()
      expect(iconFixtureWindow.__exeIconCache?.[path]).toBeUndefined()
      expect(oldQueue.has(path)).toBe(false)
      expect(currentQueue.has(path)).toBe(true)
      expect(vm.exeIconLoading).toBe(true)

      currentIcon.resolve({ success: true, icon: 'current-queue-icon' })
      await currentLoad
      expect(vm.exeIconCache[path]).toBe('current-queue-icon')
      expect(iconFixtureWindow.__exeIconCache?.[path]).toBe('current-queue-icon')
      expect(currentQueue.has(path)).toBe(false)
      expect(vm.exeIconLoading).toBe(false)
    } finally {
      oldIcon.resolve({ success: true, icon: 'stale-queue-icon' })
      currentIcon.resolve({ success: true, icon: 'current-queue-icon' })
      if (wrapper) unmountCard(wrapper)
      if (oldLoad) await Promise.allSettled([oldLoad])
      if (currentLoad) await Promise.allSettled([currentLoad])
      if (previousQueue) iconFixtureWindow.__exeIconLoadingQueue = previousQueue
      else Reflect.deleteProperty(iconFixtureWindow, '__exeIconLoadingQueue')
      if (!iconFixtureWindow.__exeIconCache && previousCache) iconFixtureWindow.__exeIconCache = previousCache
      const cache = iconFixtureWindow.__exeIconCache
      if (cache) {
        if (hadCacheEntry) Reflect.set(cache, path, previousCacheEntry)
        else Reflect.deleteProperty(cache, path)
      }
    }
  })

  it('卸载 readonly 卡片会释放本卡 storage、disguise 与主题监听器', () => {
    const addListener = vi.spyOn(window, 'addEventListener')
    const removeListener = vi.spyOn(window, 'removeEventListener')
    const { wrapper } = mountCard({
      aggregateReadOnly: true,
      aggregateTypeLabel: '软件',
    })
    const vm = wrapper.vm as any
    const appearanceHandlers = addListener.mock.calls
      .filter(([eventName]) => eventName === 'appearance-changed')
      .map(([, listener]) => listener)
    const appearanceHandler = appearanceHandlers[appearanceHandlers.length - 1]

    expect(addListener).toHaveBeenCalledWith('storage', vm.handleStorageChange)
    expect(addListener).toHaveBeenCalledWith('disguise-mode-changed', vm.updateDisguiseModeState)
    expect(appearanceHandler).toBeTypeOf('function')

    unmountCard(wrapper)

    expect(removeListener).toHaveBeenCalledWith('storage', vm.handleStorageChange)
    expect(removeListener).toHaveBeenCalledWith('disguise-mode-changed', vm.updateDisguiseModeState)
    expect(removeListener).toHaveBeenCalledWith('appearance-changed', appearanceHandler)
  })
})
