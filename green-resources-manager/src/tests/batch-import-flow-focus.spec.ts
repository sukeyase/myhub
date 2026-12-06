import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import GlobalBatchImportHost from '../components/app-shell/GlobalBatchImportHost.vue'
import {
  __resetCoordinatorForTest,
  useBatchImportCoordinator,
  type ResourcePageImportContext,
} from '../composables/useBatchImportCoordinator'
import type { ImportCandidate, ImportSourceSelectionResult } from '../types/batch-import'
import type { PageConfig } from '../types/page'
import { getFocusableElements } from '../utils/modalFocus'
import zhCN from '../locales/zh-CN'

const NOVEL_PATH = 'C:\\owned-focus-fixture\\novel.txt'

const NOVEL_PAGE: PageConfig = {
  id: 'novels',
  name: '小说',
  icon: 'novel',
  type: 'Novel',
  order: 1,
}

type HostInstance = InstanceType<typeof GlobalBatchImportHost>

interface Deferred<T> {
  promise: Promise<T>
  resolve(value: T): void
}

interface FocusFixture {
  root: HTMLDivElement
  opener: HTMLButtonElement
  backgroundList: HTMLButtonElement
  wrapper: VueWrapper<HostInstance>
  coordinator: ReturnType<typeof useBatchImportCoordinator>
  context: ResourcePageImportContext
  sourceSelection: Deferred<ImportSourceSelectionResult>
  contextDisposers: Array<() => void>
  api: ReturnType<typeof installSyntheticElectronApi>
  unmounted: boolean
}

function createDeferred<T>(): Deferred<T> {
  let resolvePromise!: (value: T) => void
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve
  })
  return {
    promise,
    resolve(value: T) {
      resolvePromise(value)
    },
  }
}

function makeCandidate(overrides: Partial<ImportCandidate> = {}): ImportCandidate {
  return {
    absolutePath: NOVEL_PATH,
    relativePath: 'novel.txt',
    kind: 'file',
    name: 'novel.txt',
    extension: '.txt',
    suggestedResourceType: 'novel',
    warning: null,
    ...overrides,
  }
}

function makeCandidates(): ImportCandidate[] {
  return [
    makeCandidate(),
    makeCandidate({
      absolutePath: 'C:\\owned-focus-fixture\\second.txt',
      relativePath: 'second.txt',
      name: 'second.txt',
    }),
  ]
}

function makeContext(): ResourcePageImportContext {
  return {
    pageId: 'novels',
    resourceType: 'Novel',
    existingItems: { value: [] },
    saveData: vi.fn().mockResolvedValue(undefined),
    notify: { toast: vi.fn() },
    mgPageId: 'novels',
    onCleanup: vi.fn(),
  }
}

function installSyntheticElectronApi(
  candidates: ImportCandidate[],
  sourceSelection: Deferred<ImportSourceSelectionResult>,
) {
  const api = {
    importSelectFolderSource: vi.fn(() => sourceSelection.promise),
    importScanFolderSource: vi.fn(async () => ({
      success: true as const,
      candidates,
      warnings: [],
    })),
    importSourceRelease: vi.fn(async () => ({ ok: true })),
    mediaGroupStartDraftScanFromImportSource: vi.fn(async () => ({
      ok: false,
      code: 'SYNTHETIC_NOT_USED',
      message: 'synthetic fixture',
    })),
    mediaGroupRevokeDraft: vi.fn(async () => ({ ok: true, state: 'revoked' })),
    createStorageBinding: vi.fn(async () => ({
      success: false,
      error: { code: 'SYNTHETIC_NOT_USED', message: '' },
    })),
  }
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    writable: true,
    value: api,
  })
  return api
}

function createFocusFixture(): FocusFixture {
  if (document.getElementById('app')) {
    throw new Error('Focus spec requires an isolated #app root owned by this test')
  }

  const sourceSelection = createDeferred<ImportSourceSelectionResult>()
  const candidates = makeCandidates()
  const context = makeContext()
  const coordinator = useBatchImportCoordinator()
  const api = installSyntheticElectronApi(candidates, sourceSelection)

  const root = document.createElement('div')
  root.id = 'app'
  const opener = document.createElement('button')
  opener.type = 'button'
  opener.dataset.testid = 'global-import-opener'
  opener.textContent = 'Open batch import'
  const backgroundList = document.createElement('button')
  backgroundList.type = 'button'
  backgroundList.dataset.testid = 'resource-list-action'
  backgroundList.textContent = 'Open resource list'
  const hostMount = document.createElement('div')
  root.append(opener, backgroundList, hostMount)
  document.body.appendChild(root)

  const contextDisposers: Array<() => void> = []
  const navigateTo = vi.fn((pageId: string) => {
    contextDisposers.push(coordinator.registerPageContext(pageId, context))
  })
  try {
    const wrapper = mount(GlobalBatchImportHost, {
      attachTo: hostMount,
      global: {
        plugins: [createI18n({ legacy: false, locale: 'zh-CN', fallbackLocale: 'zh-CN', messages: { 'zh-CN': zhCN } })],
      },
      props: {
        pages: [NOVEL_PAGE],
        registryCategories: null,
        navigateTo,
      },
    })
    opener.addEventListener('click', () => wrapper.vm.openBatchImport())
    return { root, opener, backgroundList, wrapper, coordinator, context, sourceSelection, contextDisposers, api, unmounted: false }
  } catch (error) {
    root.remove()
    throw error
  }
}

async function startGlobalEntryUntilSourcePicker(fixture: FocusFixture): Promise<void> {
  fixture.opener.focus()
  fixture.opener.click()
  await flushPromises()

  const target = fixture.wrapper.find('.target-page-item')
  expect(target.exists(), 'the real host should render its target selection').toBe(true)
  await target.trigger('click')
  await flushPromises()
  await fixture.wrapper.vm.$nextTick()
  expect(fixture.coordinator.state.phase).toBe('scanning')
  expect(fixture.api.importSelectFolderSource).toHaveBeenCalledTimes(1)
}

async function finishSyntheticScan(fixture: FocusFixture): Promise<void> {
  fixture.sourceSelection.resolve({
    success: true,
    sourceToken: 'owned-focus-source',
    displayPath: 'C:\\owned-focus-fixture',
    kind: 'folder',
  })
  await flushPromises()
  await fixture.wrapper.vm.$nextTick()
  expect(fixture.coordinator.state.phase).toBe('selecting-candidates')
}

function performUserAgentTab(modal: HTMLElement, reverse = false): KeyboardEvent {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) throw new Error('The test must have an active DOM element before Tab')

  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    cancelable: true,
    shiftKey: reverse,
  })
  active.dispatchEvent(event)

  // happy-dom dispatches keydown but does not perform the browser's default Tab movement.
  // Apply that default only when the real modalFocus listener has not prevented it.
  if (!event.defaultPrevented) {
    const tabStops = getFocusableElements(document.body)
    const activeIndex = tabStops.indexOf(active)
    let next: HTMLElement | undefined
    if (activeIndex >= 0) {
      next = tabStops[activeIndex + (reverse ? -1 : 1)]
    } else if (modal.contains(active)) {
      const inside = tabStops.filter((element) => modal.contains(element))
      next = reverse ? inside[inside.length - 1] : inside[0]
    } else {
      next = reverse ? tabStops[tabStops.length - 1] : tabStops[0]
    }
    next?.focus()
  }
  return event
}

function expectTabLoopBoundaries(modal: HTMLElement): void {
  const focusables = getFocusableElements(modal)
  expect(focusables.length).toBeGreaterThan(1)
  const first = focusables[0]
  const last = focusables[focusables.length - 1]

  first.focus()
  expect(performUserAgentTab(modal, true).defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(last)

  last.focus()
  expect(performUserAgentTab(modal).defaultPrevented).toBe(true)
  expect(document.activeElement).toBe(first)
}

let priorElectronDescriptor: PropertyDescriptor | undefined
let fixture: FocusFixture | null = null

function getFixture(): FocusFixture {
  if (!fixture) throw new Error('Focus fixture is not initialized')
  return fixture
}

function unmountFocusHost(current: FocusFixture): void {
  if (current.unmounted) return
  current.wrapper.unmount()
  current.unmounted = true
}

beforeEach(() => {
  __resetCoordinatorForTest()
  priorElectronDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  fixture = createFocusFixture()
})

afterEach(async () => {
  const current = fixture
  if (current) {
    current.coordinator.close()
    current.sourceSelection.resolve({
      success: false,
      code: 'CANCELLED',
      message: 'owned test cleanup',
    })
    unmountFocusHost(current)
    await flushPromises()
    for (let index = current.contextDisposers.length - 1; index >= 0; index -= 1) {
      current.contextDisposers[index]()
    }
    current.root.remove()
  }
  __resetCoordinatorForTest()
  if (priorElectronDescriptor) {
    Object.defineProperty(window, 'electronAPI', priorElectronDescriptor)
  } else {
    Reflect.deleteProperty(window, 'electronAPI')
  }
  priorElectronDescriptor = undefined
  fixture = null
})

describe('batch import modal focus through the real host, dialog, and coordinator', () => {
  it('keeps modal semantics, focus, and background isolation when target selection hands off to scanning', async () => {
    const current = getFixture()
    await startGlobalEntryUntilSourcePicker(current)

    const dialog = current.wrapper.get('.batch-import-content').element
    expect.soft(dialog.getAttribute('role')).toBe('dialog')
    expect.soft(dialog.getAttribute('aria-modal')).toBe('true')
    expect.soft(dialog.contains(document.activeElement)).toBe(true)
    expect.soft(current.backgroundList.closest('[inert], [aria-hidden="true"]')).not.toBeNull()
  })

  it('does not let Tab from candidates move focus to the background resource list', async () => {
    const current = getFixture()
    await startGlobalEntryUntilSourcePicker(current)
    await finishSyntheticScan(current)

    const dialog = current.wrapper.get('.batch-import-content').element
    performUserAgentTab(dialog as HTMLElement)

    expect.soft(document.activeElement).not.toBe(current.backgroundList)
    expect.soft(dialog.contains(document.activeElement)).toBe(true)
  })

  it('keeps Tab loops in each step and preserves candidate selection and tags when returning to edit', async () => {
    const current = getFixture()
    await startGlobalEntryUntilSourcePicker(current)
    await finishSyntheticScan(current)

    const dialog = current.wrapper.get('.batch-import-content').element
    expectTabLoopBoundaries(dialog as HTMLElement)
    const candidateBoxes = current.wrapper.findAll('.batch-import__file-item .batch-import__checkbox')
    expect(candidateBoxes).toHaveLength(2)
    await candidateBoxes[0].setValue(true)
    await candidateBoxes[1].setValue(false)
    await current.wrapper.get('.batch-import__button--confirm').trigger('click')
    await current.wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(dialog)
    expectTabLoopBoundaries(dialog as HTMLElement)

    const tagInput = current.wrapper.get('.batch-import__tag-input')
    await tagInput.setValue('keep-this-tag')
    await tagInput.trigger('keydown', { key: 'Enter' })
    await current.wrapper.get('.batch-import__button--confirm').trigger('click')
    await current.wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(dialog)
    expectTabLoopBoundaries(dialog as HTMLElement)
    expect(current.wrapper.find('.batch-import-confirm__tag').text()).toBe('keep-this-tag')

    await current.wrapper.get('.batch-import__button--back').trigger('click')
    await current.wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(dialog)
    expect(current.wrapper.find('.batch-import__tag-chip').text()).toBe('keep-this-tag')
    await current.wrapper.get('.batch-import__button--back').trigger('click')
    await current.wrapper.vm.$nextTick()

    const editedCandidates = current.wrapper.findAll('.batch-import__file-item .batch-import__checkbox')
    expect(editedCandidates.map((box) => (box.element as HTMLInputElement).checked)).toEqual([true, false])
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('keeps Escape, backdrop, and close blocked while saving, then restores focus after summary close', async () => {
    const current = getFixture()
    const saveGate = createDeferred<void>()
    current.context.saveData = vi.fn(() => saveGate.promise)
    await startGlobalEntryUntilSourcePicker(current)
    await finishSyntheticScan(current)

    const dialog = current.wrapper.get('.batch-import-content').element
    const firstCandidate = current.wrapper.get('.batch-import__file-item .batch-import__checkbox')
    await firstCandidate.setValue(true)
    await current.wrapper.get('.batch-import__button--confirm').trigger('click')
    await current.wrapper.vm.$nextTick()
    await current.wrapper.get('.batch-import__button--confirm').trigger('click')
    await current.wrapper.vm.$nextTick()
    await current.wrapper.get('.batch-import__button--confirm').trigger('click')
    await flushPromises()

    expect(current.coordinator.state.phase).toBe('importing')
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(current.wrapper.get('.batch-import__close-btn').attributes('disabled')).toBeDefined()
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    await current.wrapper.get('.batch-import-overlay').trigger('mousedown')
    await current.wrapper.get('.batch-import__close-btn').trigger('click')
    expect(current.coordinator.state.phase).toBe('importing')
    expect(current.wrapper.find('.batch-import-overlay').exists()).toBe(true)

    current.backgroundList.focus()
    expect(dialog.contains(document.activeElement)).toBe(true)
    saveGate.resolve(undefined)
    await flushPromises()
    await current.wrapper.vm.$nextTick()
    expect(current.coordinator.state.phase).toBe('summary')

    await current.wrapper.get('.batch-import__button--cancel').trigger('click')
    await flushPromises()
    expect(current.coordinator.state.phase).toBe('idle')
    expect(document.activeElement).toBe(current.opener)
    expect(current.backgroundList.closest('[inert], [aria-hidden="true"]')).toBeNull()
  })

  it('removes the active focus scope and restores the opener when the host unmounts during scanning', async () => {
    const current = getFixture()
    current.contextDisposers.push(current.coordinator.registerPageContext('novels', current.context))
    current.opener.focus()
    void current.coordinator.openForResourcePage(current.context)
    await flushPromises()
    await current.wrapper.vm.$nextTick()

    expect(current.coordinator.state.phase).toBe('scanning')
    expect(current.backgroundList.closest('[inert], [aria-hidden="true"]')).not.toBeNull()
    unmountFocusHost(current)
    await flushPromises()
    expect(current.backgroundList.closest('[inert], [aria-hidden="true"]')).toBeNull()
    expect(document.activeElement).toBe(current.opener)
  })

  it('cancels a stale target activation and focuses only the latest rapidly reopened session', async () => {
    const current = getFixture()
    current.opener.focus()
    current.opener.click()
    current.coordinator.close()
    await flushPromises()
    expect(current.wrapper.find('.batch-import-overlay').exists()).toBe(false)
    expect(current.backgroundList.closest('[inert], [aria-hidden="true"]')).toBeNull()
    expect(document.activeElement).toBe(current.opener)

    current.opener.focus()
    current.opener.click()
    await flushPromises()
    const targetDialog = current.wrapper.get('.batch-import-overlay .batch-import-content').element
    expect(targetDialog.contains(document.activeElement)).toBe(true)
    expect(current.backgroundList.closest('[inert], [aria-hidden="true"]')).not.toBeNull()
  })

  it('moves focus into the scanning dialog for a direct resource-page entry before source selection settles', async () => {
    const current = getFixture()
    current.contextDisposers.push(current.coordinator.registerPageContext('novels', current.context))
    current.opener.focus()
    void current.coordinator.openForResourcePage(current.context)
    await flushPromises()
    await current.wrapper.vm.$nextTick()

    expect(current.coordinator.state.phase).toBe('scanning')
    expect(current.api.importSelectFolderSource).toHaveBeenCalledTimes(1)
    const dialog = current.wrapper.get('.batch-import-content').element
    expect.soft(dialog.getAttribute('role')).toBe('dialog')
    expect.soft(dialog.contains(document.activeElement)).toBe(true)
  })
})
