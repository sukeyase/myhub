import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { Game } from '../configs/resources/game'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'
import i18n from '../locales'
import type { CategoryRecord } from '../types/category'
import ResourcesEditDialog from '../components/ResourcesEditDialog.vue'
import TagSelectionPanel from '../components/TagSelectionPanel.vue'

const appearanceBoundary = vi.hoisted(() => {
  const listeners = new Set<(detail: Record<string, unknown>) => void>()
  const unsubscribeCalls: Array<ReturnType<typeof vi.fn>> = []
  const getAppearance = vi.fn((): { themeId?: unknown } => ({ themeId: 'a' }))
  const onAppearanceChanged = vi.fn((callback: (detail: Record<string, unknown>) => void) => {
    listeners.add(callback)
    const unsubscribe = vi.fn(() => listeners.delete(callback))
    unsubscribeCalls.push(unsubscribe)
    return unsubscribe
  })

  return {
    handlers: listeners,
    unsubscribeCalls,
    manager: { getAppearance, onAppearanceChanged },
  }
})

const persistence = vi.hoisted(() => ({
  loadSettings: vi.fn(async () => ({ screenshotsPath: '' })),
  saveSettings: vi.fn(async () => true),
  saveThumbnail: vi.fn(async () => '/mock/saved-thumbnail.jpg'),
  deleteThumbnail: vi.fn(async () => true),
}))

vi.mock('../composables/useAppearance', () => ({
  __esModule: true,
  default: appearanceBoundary.manager,
  useAppearance: () => appearanceBoundary.manager,
}))

vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    ...persistence,
    dataDirectory: '/mock/data',
    thumbnailDirectories: { videos: '/mock/videos' },
  },
}))

vi.mock('../utils/NotificationService.ts', () => ({
  default: { native: vi.fn(), toast: vi.fn() },
}))

vi.mock('../utils/AlertService.ts', () => ({
  default: { warning: vi.fn(), error: vi.fn() },
}))

vi.mock('../utils/GameEngineDetector.ts', () => ({
  detectGameEngine: vi.fn(async () => null),
}))

interface DialogHarness {
  wrapper: VueWrapper
  applicationContent: HTMLElement
  onCloseCollector: ReturnType<typeof vi.fn>
  onConfirmCollector: ReturnType<typeof vi.fn>
}

const mountedWrappers = new Set<VueWrapper>()
const applicationHosts: HTMLElement[] = []
const ownedOverlayNodes = new Set<HTMLElement>()

function submitVisibleDialog() {
  requiredDialogNode('form.resource-edit-form').dispatchEvent(
    new Event('submit', { bubbles: true, cancelable: true }),
  )
}

function resetAppearanceBoundary(): void {
  appearanceBoundary.handlers.clear()
  appearanceBoundary.unsubscribeCalls.length = 0
  appearanceBoundary.manager.getAppearance.mockReset()
  appearanceBoundary.manager.getAppearance.mockReturnValue({ themeId: 'a' })
  appearanceBoundary.manager.onAppearanceChanged.mockReset()
  appearanceBoundary.manager.onAppearanceChanged.mockImplementation((callback) => {
    appearanceBoundary.handlers.add(callback)
    const unsubscribe = vi.fn(() => appearanceBoundary.handlers.delete(callback))
    appearanceBoundary.unsubscribeCalls.push(unsubscribe)
    return unsubscribe
  })
}

function rememberVisibleOverlay(): HTMLElement | null {
  const overlay = document.body.querySelector<HTMLElement>('.modal-overlay')
  if (overlay) ownedOverlayNodes.add(overlay)
  return overlay
}

function requiredDialogNode(selector: string): HTMLElement {
  const node = document.body.querySelector<HTMLElement>(selector)
  if (!node) throw new Error(`Expected the real ResourcesEditDialog node ${selector}`)
  return node
}

function mountDialog(visible = true, realForm = false, realTags = false): DialogHarness {
  const applicationContent = document.createElement('div')
  applicationContent.className = 'application-content resource-edit-dialog-test-host'
  document.body.append(applicationContent)
  applicationHosts.push(applicationContent)

  const onCloseCollector = vi.fn()
  const onConfirmCollector = vi.fn()
  const wrapper = mount(ResourcesEditDialog, {
    attachTo: applicationContent,
    props: {
      visible,
      mode: 'add',
      resourceClass: Game,
      isElectronEnvironment: false,
      onClose: onCloseCollector,
      onConfirm: onConfirmCollector,
    },
    global: {
      mocks: { $t: (key: string) => key },
      stubs: {
        AppIcon: true,
        ResourceMetadataForm: realForm ? false : { template: '<div data-testid="resource-metadata-form-stub" />' },
        TagSelectionPanel: realTags ? false : { template: '<aside data-testid="tag-selection-panel-stub" />' },
      },
    },
  })
  mountedWrappers.add(wrapper)
  rememberVisibleOverlay()
  return { wrapper, applicationContent, onCloseCollector, onConfirmCollector }
}

describe('resource confirmation ownership', () => {
  it('accepts one asynchronous confirmation and discards it after the dialog closes', async () => {
    const harness = mountDialog()
    let release!: (value: boolean) => void
    const confirmation = vi.fn(() => new Promise<boolean>(resolve => { release = resolve }))
    await harness.wrapper.setProps({ customValidation: () => true, customConfirmHandler: confirmation })
    submitVisibleDialog()
    submitVisibleDialog()
    await flushPromises()
    expect(confirmation).toHaveBeenCalledTimes(1)
    await harness.wrapper.setProps({ visible: false })
    release(true)
    await flushPromises()
    expect(harness.onConfirmCollector).not.toHaveBeenCalled()
  })

  it('allows retry after a declined confirmation and emits only its accepted result', async () => {
    const harness = mountDialog()
    const confirmation = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    await harness.wrapper.setProps({ customValidation: () => true, customConfirmHandler: confirmation })
    submitVisibleDialog()
    await flushPromises()
    expect(harness.onConfirmCollector).not.toHaveBeenCalled()
    submitVisibleDialog()
    await flushPromises()
    expect(confirmation).toHaveBeenCalledTimes(2)
    expect(harness.onConfirmCollector).toHaveBeenCalledTimes(1)
    expect(harness.onConfirmCollector.mock.calls[0][0].id).toEqual(expect.any(String))
    expect(harness.wrapper.emitted('confirm')?.[0]).toHaveLength(1)
    submitVisibleDialog()
    await flushPromises()
    expect(harness.onConfirmCollector).toHaveBeenCalledTimes(1)
  })

  it('emits selected custom category ids only when add-category selection is enabled', async () => {
    const category: CategoryRecord = {
      id: 'custom-1234567890-deadbeef',
      kind: 'custom',
      displayName: 'QA category',
      icon: 'folder',
      color: '',
      description: '',
      allowedResourceTypes: [],
      parentId: null,
      sortOrder: 1,
      isHidden: false,
      version: 1,
      createdAt: 't',
      updatedAt: 't',
    }
    ;(window as any).electronAPI = {
      categoryList: vi.fn(async () => ({ ok: true, data: { categories: [category] } })),
    }
    const wrapper = mount(ResourcesEditDialog, {
      attachTo: document.body,
      props: {
        visible: true,
        mode: 'add',
        resourceClass: Game,
        isElectronEnvironment: false,
        enableCustomCategorySelection: true,
        customValidation: () => true,
      },
      global: {
        plugins: [i18n],
        mocks: { $t: (key: string) => key },
        stubs: {
          AppIcon: true,
          ResourceMetadataForm: { template: '<div />' },
          TagSelectionPanel: { template: '<aside />' },
        },
      },
    })
    mountedWrappers.add(wrapper)
    await flushPromises()
    const categoryCheckbox = requiredDialogNode('.compatible-category-selector__option input') as HTMLInputElement
    categoryCheckbox.checked = true
    categoryCheckbox.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()
    submitVisibleDialog()
    await flushPromises()

    expect(wrapper.emitted('confirm')?.[0]?.[1]).toEqual([category.id])
    expect(wrapper.emitted('confirm')?.[0]).toHaveLength(2)
  })
})

function unmountDialog(wrapper: VueWrapper): void {
  wrapper.unmount()
  mountedWrappers.delete(wrapper)
}

function expectNoPersistentConfirmationOrWrites(harness: DialogHarness): void {
  expect(harness.onConfirmCollector).not.toHaveBeenCalled()
  expect(persistence.saveSettings).not.toHaveBeenCalled()
  expect(persistence.saveThumbnail).not.toHaveBeenCalled()
  expect(persistence.deleteThumbnail).not.toHaveBeenCalled()
}

function expectNoConfirmationOrPersistence(harness: DialogHarness): void {
  expect(harness.wrapper.emitted('confirm')).toBeUndefined()
  expectNoPersistentConfirmationOrWrites(harness)
}

function expectNoClose(harness: DialogHarness): void {
  expect(harness.onCloseCollector).not.toHaveBeenCalled()
  expect(harness.wrapper.emitted('close')).toBeUndefined()
}

function expectCloseCount(harness: DialogHarness, count: number): void {
  expect(harness.onCloseCollector).toHaveBeenCalledTimes(count)
  expect(harness.wrapper.emitted('close')).toHaveLength(count)
}

async function dispatchMouse(selector: string, type: 'click' | 'mousedown'): Promise<void> {
  requiredDialogNode(selector).dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
  await nextTick()
}

async function dispatchEscape(target: EventTarget): Promise<void> {
  target.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  }))
  await nextTick()
}

beforeEach(() => {
  resetAppearanceBoundary()
  persistence.loadSettings.mockClear()
  persistence.saveSettings.mockClear()
  persistence.saveThumbnail.mockClear()
  persistence.deleteThumbnail.mockClear()
  __resetThemeAssetsForTest()
})

afterEach(() => {
  for (const wrapper of mountedWrappers) wrapper.unmount()
  mountedWrappers.clear()
  for (const overlay of ownedOverlayNodes) overlay.remove()
  ownedOverlayNodes.clear()
  for (const host of applicationHosts.splice(0)) host.remove()
  delete (window as any).electronAPI

  const remainingAppearanceListeners = appearanceBoundary.handlers.size
  appearanceBoundary.handlers.clear()
  __resetThemeAssetsForTest()
  vi.restoreAllMocks()
  vi.clearAllMocks()

  expect(remainingAppearanceListeners).toBe(0)
})

describe('TagSelectionPanel projection', () => {
  it('reads each tag name once and reuses it across search while preserving per-field selection', async () => {
    const namesRead = vi.fn()
    const available = Array.from({ length: 64 }, (_, index) => {
      const tag = {
        get name() {
          namesRead()
          return 'Alpha ' + index
        },
        count: index + 1,
      }
      // Keep test-utils' mount-time ref scan out of the component's getter count.
      return Object.defineProperty(tag, 'name', { enumerable: false })
    })
    const wrapper = mount(TagSelectionPanel, {
      props: {
        visible: true,
        availableTags: ['Beta shared', 'Alpha shared'],
        tagFields: [
          { key: 'tags', label: 'Tags', currentTags: ['Alpha 0'], availableTags: available },
          { key: 'people', label: 'People', currentTags: [], availableTags: [] },
          { key: 'project', label: 'Project', currentTags: [] },
        ],
      },
    })
    mountedWrappers.add(wrapper)
    const mountReads = namesRead.mock.calls.length
    namesRead.mockClear()

    await wrapper.get('input').setValue('  aLpHa  ')
    const searchReads = namesRead.mock.calls.length
    expect([mountReads, searchReads]).toEqual([64, 0])

    const [tags, people, project] = wrapper.findAll('.tag-list-section')
    expect(tags.get('.tag-count-badge').text()).toBe('64')
    expect(tags.findAll('button')).toHaveLength(64)
    expect(tags.get('button').attributes('aria-pressed')).toBe('true')
    expect(tags.get('.tag-count').text()).toBe('1')
    expect(people.text()).toContain('没有匹配的标签')
    expect(people.find('button').exists()).toBe(false)
    const shared = project.get('button')
    expect(shared.text()).toBe('Alpha shared')
    expect(shared.attributes('aria-pressed')).toBe('false')
    await shared.trigger('click')
    expect(wrapper.emitted('select-tag')).toEqual([[{ fieldKey: 'project', tag: 'Alpha shared' }]])

    await wrapper.setProps({ tagFields: [], currentTags: ['Alpha shared'] })
    const single = wrapper.get('.tag-list button')
    expect(single.attributes('aria-pressed')).toBe('true')
    await single.trigger('click')
    expect(wrapper.emitted('select-tag')?.[1]).toEqual(['Alpha shared'])
  })
})

describe('ResourcesEditDialog 上层浮层与受控取消契约', () => {
  it('real form/tag siblings retain empty fields, selected custom tags, and cancel without writes', async () => {
    const harness = mountDialog(true, true, true)
    await harness.wrapper.setProps({ availableTags: ['Global tag'], availableTagsByField: { developers: [], tags: ['Legacy custom label'] } })
    await flushPromises()
    const tagPanel = requiredDialogNode('.resource-tag-panel')
    expect(tagPanel.parentElement).toBe(requiredDialogNode('.modal-wrapper'))
    expect(requiredDialogNode('.modal-content').nextElementSibling).toBe(tagPanel)
    const sections = tagPanel.querySelectorAll('.tag-list-section')
    expect(sections[0].querySelectorAll('button')).toHaveLength(0)
    expect(sections[0].textContent).toContain('暂无可用标签')
    const customTag = Array.from(tagPanel.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.includes('Legacy custom label'))!
    expect(customTag).toBeDefined()
    customTag.click(); await nextTick(); await flushPromises()
    expect((harness.wrapper.vm as any).formData.tags).toEqual(['Legacy custom label'])
    expect((harness.wrapper.vm as any).formData.developers).toEqual([])
    expect(customTag.getAttribute('aria-pressed')).toBe('true')
    await dispatchMouse('.resource-tag-panel', 'mousedown')
    expectNoClose(harness)
    await dispatchMouse('.btn-cancel', 'click')
    expectCloseCount(harness, 1)
    expectNoConfirmationOrPersistence(harness)
  })

  it('real engine dropdown consumes first Escape; second closes dialog without persistence', async () => {
    const harness = mountDialog(true, true)
    await flushPromises()
    const input = requiredDialogNode('.select-trigger input')
    input.click()
    await nextTick()
    expect(document.body.querySelector('[role="listbox"]')).not.toBeNull()
    await dispatchEscape(input)
    expect(document.body.querySelector('[role="listbox"]')).toBeNull()
    expectNoClose(harness)
    await dispatchEscape(input)
    expectCloseCount(harness, 1)
    expectNoConfirmationOrPersistence(harness)
  })

  it('真实 overlay 脱离 application-content，并保留 modal 与 Tag 面板兄弟关系', () => {
    const harness = mountDialog()
    const overlay = rememberVisibleOverlay()

    expect(overlay).not.toBeNull()
    expect(document.body.contains(overlay)).toBe(true)
    expect(harness.applicationContent.contains(overlay)).toBe(false)

    const modalWrapper = requiredDialogNode('.modal-wrapper')
    const modalContent = modalWrapper.querySelector('.modal-content')
    const tagPanel = modalWrapper.querySelector('[data-testid="tag-selection-panel-stub"]')
    expect(modalContent).not.toBeNull()
    expect(tagPanel).not.toBeNull()
    expect(modalContent?.parentElement).toBe(modalWrapper)
    expect(tagPanel?.parentElement).toBe(modalWrapper)
    expect(modalContent?.nextElementSibling).toBe(tagPanel)
    expectNoConfirmationOrPersistence(harness)
  })

  it('modal 内部冒泡到 document 的 Escape 只触发一次 close，不确认资源', async () => {
    const harness = mountDialog()
    const modalContent = requiredDialogNode('.modal-content')

    await dispatchEscape(modalContent)
    await flushPromises()

    expectCloseCount(harness, 1)
    expectNoConfirmationOrPersistence(harness)
  })

  it.each([
    { label: '标题栏关闭按钮', selector: '.btn-close' },
    { label: '取消按钮', selector: '.btn-cancel' },
  ])('$label 通过真实按钮只触发 close', async ({ selector }) => {
    const harness = mountDialog()

    await dispatchMouse(selector, 'click')
    await flushPromises()

    expectCloseCount(harness, 1)
    expectNoConfirmationOrPersistence(harness)
  })

  it('只有 overlay 外侧 mousedown 取消；内部 mousedown 保持打开', async () => {
    const harness = mountDialog()

    await dispatchMouse('.modal-content', 'mousedown')
    expectNoClose(harness)
    expect(rememberVisibleOverlay()).not.toBeNull()

    await dispatchMouse('.modal-overlay', 'mousedown')
    await flushPromises()

    expectCloseCount(harness, 1)
    expectNoConfirmationOrPersistence(harness)
  })

  it('visible 周期控制 Escape 监听；false→true→false→true 不累积，卸载后清理 DOM 与监听', async () => {
    // vi.spyOn 默认 call-through；不安装 mockImplementation，document 仍分发真实事件。
    const addEventListener = vi.spyOn(document, 'addEventListener')
    const removeEventListener = vi.spyOn(document, 'removeEventListener')
    const keydownAdds = () => addEventListener.mock.calls.filter(([type]) => type === 'keydown')
    const keydownRemoves = () => removeEventListener.mock.calls.filter(([type]) => type === 'keydown')

    const initiallyVisible = mountDialog(true)
    const initialOverlay = rememberVisibleOverlay()
    const initialRegistration = keydownAdds()[0]
    expect(keydownAdds()).toHaveLength(1)
    expect(initialRegistration).toBeDefined()
    await dispatchEscape(document)
    expectCloseCount(initiallyVisible, 1)

    unmountDialog(initiallyVisible.wrapper)
    expect(document.body.contains(initialOverlay)).toBe(false)
    expect(keydownRemoves()).toHaveLength(1)
    expect(keydownRemoves()[0]).toEqual(initialRegistration)
    await dispatchEscape(document)
    expect(initiallyVisible.onCloseCollector).toHaveBeenCalledTimes(1)
    expectNoPersistentConfirmationOrWrites(initiallyVisible)

    addEventListener.mockClear()
    removeEventListener.mockClear()
    const harness = mountDialog(false)

    expect(keydownAdds()).toHaveLength(0)
    await dispatchEscape(document)
    expectNoClose(harness)
    expectNoConfirmationOrPersistence(harness)

    await harness.wrapper.setProps({ visible: true })
    await flushPromises()
    const firstOverlay = rememberVisibleOverlay()
    expect(firstOverlay).not.toBeNull()
    const firstRegistration = keydownAdds()[0]
    expect(keydownAdds()).toHaveLength(1)
    expect(firstRegistration).toBeDefined()
    await dispatchEscape(document)
    expectCloseCount(harness, 1)

    await harness.wrapper.setProps({ visible: false })
    await flushPromises()
    expect(document.body.querySelector('.modal-overlay')).toBeNull()
    expect(keydownRemoves()).toHaveLength(1)
    expect(keydownRemoves()[0]).toEqual(firstRegistration)
    await dispatchEscape(document)
    expectCloseCount(harness, 1)

    await harness.wrapper.setProps({ visible: true })
    await flushPromises()
    const secondOverlay = rememberVisibleOverlay()
    expect(secondOverlay).not.toBeNull()
    const secondRegistration = keydownAdds()[1]
    expect(keydownAdds()).toHaveLength(2)
    expect(secondRegistration).toEqual(firstRegistration)
    await dispatchEscape(document)
    expectCloseCount(harness, 2)
    expectNoConfirmationOrPersistence(harness)

    unmountDialog(harness.wrapper)
    expect(document.body.contains(secondOverlay)).toBe(false)
    expect(keydownRemoves()).toHaveLength(2)
    expect(keydownRemoves()[1]).toEqual(secondRegistration)
    await dispatchEscape(document)
    await flushPromises()

    expect(harness.onCloseCollector).toHaveBeenCalledTimes(2)
    expectNoPersistentConfirmationOrWrites(harness)
  })
})
