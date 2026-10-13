import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const collectionsBoundary = vi.hoisted(() => ({
  loadCollections: vi.fn(),
  saveCollections: vi.fn(),
  videos: [] as Array<{ id: string; name: string; thumbnail?: string }>,
}))

vi.mock('../utils/VideoManager.ts', () => ({
  default: class VideoManagerMock {
    async loadVideos() {}
    getVideos() { return collectionsBoundary.videos }
  },
}))

vi.mock('../utils/SaveManager.ts', () => ({
  default: {
    loadCollections: (...args: unknown[]) => collectionsBoundary.loadCollections(...args),
    saveCollections: (...args: unknown[]) => collectionsBoundary.saveCollections(...args),
  },
}))

import CollectionsView from '../pages/CollectionsView.vue'
import i18n from '../locales'

const mountedWrappers: Array<{ unmount: () => void }> = []
const mountedHosts: HTMLElement[] = []
const foreignTeleports: HTMLElement[] = []
const collectionsViewPath = resolve(process.cwd(), 'src/pages/CollectionsView.vue')
let preexistingTeleports = new Set<HTMLElement>()
let ownedTeleports = new Set<HTMLElement>()
let originalElectronApiDescriptor: PropertyDescriptor | undefined
let selectImageFileMock = vi.fn()

async function mountCollections() {
  const host = document.createElement('div')
  host.dataset.collectionsTestHost = 'true'
  document.body.append(host)
  mountedHosts.push(host)
  const wrapper = mount(CollectionsView as any, {
    attachTo: host,
    global: {
      plugins: [i18n as any],
      stubs: {
        AppIcon: { template: '<span aria-hidden="true" />' },
        FunTag: { template: '<span />' },
      },
    },
  })
  mountedWrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

function translated(key: string, values?: Record<string, unknown>) {
  return i18n.global.t(key, values as any)
}

function dialogElement() {
  const overlay = Array.from(
    document.body.querySelectorAll<HTMLElement>('.grm-desktop-collections__overlay')
  ).find(candidate => !preexistingTeleports.has(candidate))
  if (overlay) ownedTeleports.add(overlay)
  return overlay?.querySelector<HTMLElement>('.grm-desktop-collections__dialog') ?? null
}

function ownedDialogWrapper(element: HTMLElement | null) {
  const dialog = dialogElement()
  if (!element || !dialog?.contains(element)) throw new Error('Element is outside the owned collections dialog')
  return new DOMWrapper(element)
}

function ownedOverlayWrapper(overlay: HTMLElement | null) {
  const dialog = dialogElement()
  if (!overlay || dialog?.closest('.grm-desktop-collections__overlay') !== overlay) {
    throw new Error('Element is outside the owned collections overlay')
  }
  return new DOMWrapper(overlay)
}

function addForeignCollectionsDialog() {
  const overlay = document.createElement('div')
  overlay.className = 'grm-desktop-collections__overlay'
  const dialog = document.createElement('section')
  dialog.className = 'grm-desktop-collections__dialog'
  const clicks = { close: 0, clear: 0, video: 0 }
  const closeButton = document.createElement('button')
  closeButton.type = 'button'
  closeButton.className = 'grm-desktop-collections__icon-action'
  closeButton.textContent = 'Foreign close'
  closeButton.addEventListener('click', () => {
    clicks.close += 1
  })
  const selectedCount = document.createElement('span')
  selectedCount.className = 'selected-count'
  selectedCount.textContent = 'Foreign selected count: 7'
  const clearButton = document.createElement('button')
  clearButton.type = 'button'
  clearButton.className = 'btn-clear'
  clearButton.textContent = 'Foreign clear'
  clearButton.addEventListener('click', () => {
    clicks.clear += 1
  })
  const videoItem = document.createElement('button')
  videoItem.type = 'button'
  videoItem.className = 'video-item'
  videoItem.textContent = 'Foreign video'
  videoItem.addEventListener('click', () => {
    clicks.video += 1
  })
  dialog.append(closeButton, selectedCount, clearButton, videoItem)
  overlay.append(dialog)
  preexistingTeleports.add(overlay)
  foreignTeleports.push(overlay)
  document.body.prepend(overlay)
  return { overlay, dialog, closeButton, selectedCount, clearButton, videoItem, clicks }
}

function fieldControl(field: string, controlSelector = 'input') {
  const control = dialogElement()?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `.grm-desktop-collections__field--${field} ${controlSelector}`
  )
  if (!control) throw new Error(`Missing form control for ${field}`)
  return control
}

function setFieldValue(control: HTMLInputElement | HTMLTextAreaElement, value: string) {
  control.value = value
  control.dispatchEvent(new Event('input', { bubbles: true }))
}

function cleanupMountedCollections() {
  try {
    mountedWrappers.splice(0).forEach(wrapper => wrapper.unmount())
  } finally {
    mountedHosts.splice(0).forEach(host => host.remove())
    ownedTeleports.forEach(teleport => teleport.remove())
    ownedTeleports.clear()
  }
}

beforeEach(() => {
  preexistingTeleports = new Set(Array.from(
    document.body.querySelectorAll<HTMLElement>('.grm-desktop-collections__overlay')
  ))
  ownedTeleports = new Set()
  collectionsBoundary.loadCollections.mockReset().mockResolvedValue([])
  collectionsBoundary.saveCollections.mockReset().mockResolvedValue(true)
  collectionsBoundary.videos = [{ id: 'video-1', name: 'Evening walk' }]
  originalElectronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  selectImageFileMock = vi.fn().mockResolvedValue('covers/evening-journeys.jpg')
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: { selectImageFile: selectImageFileMock },
  })
})

afterEach(() => {
  try {
    cleanupMountedCollections()
  } finally {
    foreignTeleports.splice(0).forEach(teleport => teleport.remove())
    preexistingTeleports.clear()
    if (originalElectronApiDescriptor) {
      Object.defineProperty(window, 'electronAPI', originalElectronApiDescriptor)
    } else {
      delete (window as any).electronAPI
    }
  }
})

describe('CollectionsView presentation rebuild', () => {
  it('shows a usable empty state and opens the floating dialog from its invitation', async () => {
    const wrapper = await mountCollections()
    const emptyAction = wrapper.get('.grm-desktop-collections__empty-action')

    expect(wrapper.attributes('aria-label')).toBe(translated('views.collections.name'))
    expect(wrapper.get('.grm-desktop-collections__empty-state h3').text())
      .toBe(translated('collections.noCollections'))
    expect(wrapper.findAll('.grm-desktop-collections__primary-action')).toHaveLength(2)

    await emptyAction.trigger('click')
    await nextTick()

    const dialog = dialogElement()
    const overlay = dialog?.closest<HTMLElement>('.grm-desktop-collections__overlay')
    expect(dialog).not.toBeNull()
    expect(overlay?.parentElement).toBe(document.body)
    expect(dialog?.getAttribute('role')).toBe('dialog')
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    expect(dialog?.getAttribute('aria-labelledby')).toBe('collections-dialog-title')
    expect(dialog?.querySelector('#collections-dialog-title')?.textContent?.trim())
      .toBe(translated('collections.addCollection'))
    expect(dialog?.querySelector('.grm-desktop-collections__dialog-context')?.textContent?.trim())
      .toBe(translated('views.collections.name'))
    expect(document.activeElement).toBe(fieldControl('name'))

    dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()

    expect(dialogElement()).toBeNull()
    expect(document.activeElement).toBe(emptyAction.element)
  })

  it('renders the loaded video collection title, count, cover, and no-cover state', async () => {
    collectionsBoundary.loadCollections.mockResolvedValueOnce([
      {
        id: 'collection-cover',
        name: 'Long evening recording collection',
        series: '',
        description: '',
        tags: [],
        actors: [],
        videoIds: ['video-1', 'video-2', 'video-3'],
        thumbnail: 'covers/evening.jpg',
      },
      {
        id: 'collection-empty-cover',
        name: 'No cover yet',
        series: '',
        description: '',
        tags: [],
        actors: [],
        videoIds: [],
        thumbnail: '',
      },
    ])

    const wrapper = await mountCollections()
    const cards = wrapper.findAll('.grm-desktop-collections__card')

    expect(cards).toHaveLength(2)
    expect(cards[0].get('.grm-desktop-collections__title').text())
      .toBe('Long evening recording collection')
    expect(cards[0].get('.grm-desktop-collections__video-count').text())
      .toContain(translated('collections.containsVideos', { count: 3 }))
    expect(cards[0].get('img').attributes('src')).toBe('covers/evening.jpg')
    expect(cards[0].get('img').attributes('alt')).toBe('Long evening recording collection')
    expect(cards[1].get('.grm-desktop-collections__thumbnail-placeholder').attributes('aria-label'))
      .toBe(translated('collections.noThumbnail'))
    expect(wrapper.find('.grm-desktop-collections__empty-state').exists()).toBe(false)
  })

  it('keeps keyboard focus inside the dialog and restores the header trigger after close and backdrop clicks', async () => {
    const wrapper = await mountCollections()
    const headerAction = wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__primary-action')

    await headerAction.trigger('click')
    await nextTick()

    let dialog = dialogElement()
    let closeButton = dialog?.querySelector<HTMLElement>('.grm-desktop-collections__icon-action')
    let createButton = dialog?.querySelector<HTMLElement>('.grm-desktop-collections__dialog-footer .grm-desktop-collections__primary-action')
    expect(dialog).not.toBeNull()
    closeButton?.focus()
    closeButton?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }))
    expect(document.activeElement).toBe(createButton)
    createButton?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    expect(document.activeElement).toBe(closeButton)

    await ownedDialogWrapper(closeButton).trigger('click')
    await nextTick()
    expect(dialogElement()).toBeNull()
    expect(document.activeElement).toBe(headerAction.element)

    await headerAction.trigger('click')
    await nextTick()
    dialog = dialogElement()
    const overlay = dialog?.closest<HTMLElement>('.grm-desktop-collections__overlay')
    await ownedDialogWrapper(dialog).trigger('click')
    expect(dialogElement()).toBe(dialog)
    await ownedOverlayWrapper(overlay).trigger('click')
    await nextTick()
    expect(dialogElement()).toBeNull()
    expect(document.activeElement).toBe(headerAction.element)
  })

  it('preserves creation fields, selected video IDs, and the SaveManager payload', async () => {
    const wrapper = await mountCollections()
    await wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__primary-action').trigger('click')
    await nextTick()
    const dialog = dialogElement()

    setFieldValue(fieldControl('name'), 'Evening journeys')
    setFieldValue(fieldControl('series'), 'Coastal walks')
    const tagInput = fieldControl('tags', '.tag-input')
    setFieldValue(tagInput, 'slow cinema')
    tagInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    setFieldValue(fieldControl('description', 'textarea'), 'Clips saved for later viewing.')

    const browseButton = dialog?.querySelector<HTMLButtonElement>(
      '.grm-desktop-collections__field--thumbnail .btn-browse'
    )
    expect(browseButton).not.toBeNull()
    await ownedDialogWrapper(browseButton).trigger('click')
    await flushPromises()
    expect(dialogElement()).not.toBeNull()
    expect(collectionsBoundary.saveCollections).not.toHaveBeenCalled()
    expect(selectImageFileMock).toHaveBeenCalledTimes(1)

    const videoItem = dialog?.querySelector<HTMLElement>('.video-item')
    expect(videoItem).not.toBeNull()
    await ownedDialogWrapper(videoItem).trigger('click')
    await nextTick()
    expect(dialog?.querySelector('.selected-count')?.textContent).toContain('1')

    const clearSelectionButton = dialog?.querySelector<HTMLButtonElement>('.btn-clear')
    expect(clearSelectionButton).not.toBeNull()
    await ownedDialogWrapper(clearSelectionButton).trigger('click')
    await nextTick()
    expect(dialogElement()).not.toBeNull()
    expect(collectionsBoundary.saveCollections).not.toHaveBeenCalled()
    try {
      expect(dialog?.querySelector('.selected-count')?.textContent).toContain('0')
    } catch (error) {
      if (process.env.GRM_COLLECTION_DIAGNOSTIC === '1') {
        try {
          const dialogs = Array.from(document.body.querySelectorAll<HTMLElement>('.grm-desktop-collections__dialog'))
          const uniqueDialog = dialogs.length === 1 ? dialogs[0] : null
          const overlays = Array.from(document.body.querySelectorAll<HTMLElement>('.grm-desktop-collections__overlay'))
          const owningOverlay = uniqueDialog?.closest<HTMLElement>('.grm-desktop-collections__overlay') ?? null
          const bodySelectedCounts = Array.from(document.body.querySelectorAll<HTMLElement>('.selected-count'))
          const bodyClearButtons = Array.from(document.body.querySelectorAll<HTMLButtonElement>('.btn-clear'))
          const dialogSelectedCount = uniqueDialog?.querySelector<HTMLElement>('.selected-count') ?? null
          const dialogClearButton = uniqueDialog?.querySelector<HTMLButtonElement>('.btn-clear') ?? null
          const currentClearButton = bodyClearButtons[0] ?? null
          const videoSelector = wrapper.findComponent({ name: 'VideoSelector' })
          const diagnostic = {
            dialog: {
              count: dialogs.length,
              unique: uniqueDialog !== null,
              overlayCount: overlays.length,
              owningOverlayClass: owningOverlay?.className ?? null,
            },
            bodyMatches: {
              selectedCountCount: bodySelectedCounts.length,
              selectedCountSameAsUniqueDialog: Boolean(uniqueDialog && bodySelectedCounts[0] === dialogSelectedCount),
              clearButtonCount: bodyClearButtons.length,
              clearButtonSameAsUniqueDialog: Boolean(uniqueDialog && currentClearButton === dialogClearButton),
            },
            parentVideoIds: (wrapper.vm as unknown as { newCollection: { videoIds: string[] } }).newCollection.videoIds,
            child: videoSelector.exists()
              ? {
                  selectedVideos: videoSelector.props('selectedVideos'),
                  emitted: videoSelector.emitted('update:selectedVideos') ?? [],
                }
              : null,
            button: currentClearButton
              ? {
                  type: currentClearButton.getAttribute('type'),
                  disabled: currentClearButton.disabled,
                  isConnected: currentClearButton.isConnected,
                  closestFormClass: currentClearButton.closest('form')?.className ?? null,
                  isClickedButton: currentClearButton === clearSelectionButton,
                }
              : {
                  type: clearSelectionButton?.getAttribute('type') ?? null,
                  disabled: clearSelectionButton?.disabled ?? null,
                  isConnected: clearSelectionButton?.isConnected ?? false,
                  closestFormClass: clearSelectionButton?.closest('form')?.className ?? null,
                  isClickedButton: false,
                },
            counts: {
              dialog: uniqueDialog ? Array.from(uniqueDialog.querySelectorAll('.selected-count')).map(node => node.textContent) : [],
              global: bodySelectedCounts.map(node => node.textContent),
            },
          }
          process.stderr.write(`[GRM_COLLECTION_DIAGNOSTIC] ${JSON.stringify(diagnostic)}\n`)
          if (process.env.GRM_COLLECTION_DIAGNOSTIC_FILE === '1') {
            const approvedProjectRoot = 'C:/Users/34036/Desktop/codex/GreenResourcesManager/green-resources-manager'
            const approvedResultsDirectory = 'C:/Users/34036/Desktop/codex/GreenResourcesManager/deepseek-tasks/results'
            const actualWorkingDirectory = realpathSync(process.cwd())
            const actualResultsDirectory = realpathSync(approvedResultsDirectory)
            if (
              resolve(actualWorkingDirectory).toLowerCase() !== resolve(approvedProjectRoot).toLowerCase() ||
              resolve(actualResultsDirectory).toLowerCase() !== resolve(approvedResultsDirectory).toLowerCase() ||
              !statSync(actualResultsDirectory).isDirectory()
            ) {
              throw new Error('Diagnostic output path is not the approved project directory')
            }
            const diagnosticPath = resolve(actualResultsDirectory, 'collections-clear-diagnostic-20260930.json')
            writeFileSync(diagnosticPath, `${JSON.stringify(diagnostic)}\n`, {
              encoding: 'utf8',
              flag: 'wx',
            })
          }
        } catch {
          // Preserve the original assertion failure if snapshot formatting or output fails.
        }
      }
      throw error
    }

    await ownedDialogWrapper(dialog?.querySelector<HTMLElement>('.video-item') ?? null).trigger('click')
    await nextTick()
    expect(dialog?.querySelector('.selected-count')?.textContent).toContain('1')

    const expectedLabels = [
      'collections.collectionName',
      'collections.seriesName',
      'collections.actors',
      'collections.tags',
      'collections.description',
      'collections.thumbnail',
      'collections.selectVideos',
    ]
    for (const key of expectedLabels) {
      expect(dialog?.textContent).toContain(translated(key))
    }

    const createButton = dialog?.querySelector<HTMLButtonElement>(
      '.grm-desktop-collections__dialog-footer .grm-desktop-collections__primary-action'
    )
    expect(createButton).not.toBeNull()
    await ownedDialogWrapper(createButton).trigger('click')
    await flushPromises()

    expect(collectionsBoundary.saveCollections).toHaveBeenCalledTimes(1)
    const savedCollections = collectionsBoundary.saveCollections.mock.calls[0][0]
    expect(savedCollections).toHaveLength(1)
    expect(savedCollections[0]).toMatchObject({
      name: 'Evening journeys',
      series: 'Coastal walks',
      tags: ['slow cinema'],
      actors: [],
      description: 'Clips saved for later viewing.',
      videoIds: ['video-1'],
      thumbnail: 'covers/evening-journeys.jpg',
    })
    expect(selectImageFileMock).toHaveBeenCalledTimes(1)
    expect(typeof savedCollections[0].id).toBe('string')
    expect(dialogElement()).toBeNull()
    expect(document.activeElement).toBe(wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__primary-action').element)
  })

  it('compiles all A/B/D theme selectors against their complete collection targets', () => {
    const source = readFileSync(collectionsViewPath, 'utf8')
    const parsed = parse(source, { filename: collectionsViewPath })
    expect(parsed.errors).toEqual([])

    const scopedStyle = parsed.descriptor.styles.find(style => style.scoped)
    if (!scopedStyle) throw new Error('CollectionsView.vue scoped stylesheet is missing')

    const scopeId = (CollectionsView as any).__scopeId
    if (typeof scopeId !== 'string') throw new Error('CollectionsView.vue scoped style id is missing')
    const compiledStyle = compileStyle({
      filename: collectionsViewPath,
      id: scopeId,
      source: scopedStyle.content,
      scoped: true,
    })
    expect(compiledStyle.errors).toEqual([])

    const compiledThemeSelectors = Array.from(compiledStyle.code.matchAll(/([^{}]+)\s*\{/g))
      .map(match => match[1].trim())
      .filter(selector => selector.includes('[data-theme='))
    expect(compiledThemeSelectors).toEqual([
      '[data-theme="a"] .grm-desktop-collections__card',
      '[data-theme="a"] .grm-desktop-collections__empty-mark',
      '[data-theme="b"] .grm-desktop-collections__card',
      '[data-theme="b"] .grm-desktop-collections__empty-mark',
      '[data-theme="d"] .grm-desktop-collections__card',
      '[data-theme="d"] .grm-desktop-collections__thumbnail-placeholder::after',
      '[data-theme="d"] .grm-desktop-collections__empty-mark',
    ])

    const bareThemeRoots = compiledThemeSelectors.filter(selector =>
      /^\[data-theme=["'](?:a|b|d)["']\]$/.test(selector)
    )
    expect(bareThemeRoots).toEqual([])
  })

  it('ignores foreign same-name dialog controls during selection and clear', async () => {
    const foreign = addForeignCollectionsDialog()
    const wrapper = await mountCollections()
    const headerAction = wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__primary-action')
    await headerAction.trigger('click')
    await nextTick()

    let dialog = dialogElement()
    expect(dialog).not.toBeNull()
    expect(dialog?.closest('.grm-desktop-collections__overlay')).not.toBe(foreign.overlay)

    const videoItem = dialog?.querySelector<HTMLElement>('.video-item')
    expect(videoItem).not.toBeNull()
    expect(videoItem).not.toBe(foreign.videoItem)
    await ownedDialogWrapper(videoItem).trigger('click')
    await nextTick()

    expect(dialog?.querySelector('.selected-count')?.textContent).toContain('1')
    expect(foreign.selectedCount.textContent).toBe('Foreign selected count: 7')

    const clearButton = dialog?.querySelector<HTMLButtonElement>('.btn-clear')
    expect(clearButton).not.toBeNull()
    expect(clearButton).not.toBe(foreign.clearButton)
    await ownedDialogWrapper(clearButton).trigger('click')
    await nextTick()
    expect(dialog?.querySelector('.selected-count')?.textContent).toContain('0')
    expect(collectionsBoundary.saveCollections).not.toHaveBeenCalled()
    expect(foreign.clicks.clear).toBe(0)

    const closeButton = dialog?.querySelector<HTMLButtonElement>('.grm-desktop-collections__icon-action')
    expect(closeButton).not.toBeNull()
    expect(closeButton).not.toBe(foreign.closeButton)
    const firstDialog = dialog
    await ownedDialogWrapper(closeButton).trigger('click')
    await nextTick()
    expect(dialogElement()).toBeNull()
    expect(foreign.overlay.isConnected).toBe(true)
    expect(foreign.clicks.close).toBe(0)
    expect(foreign.clicks.video).toBe(0)

    await headerAction.trigger('click')
    await nextTick()
    dialog = dialogElement()
    expect(dialog).not.toBeNull()
    expect(dialog).not.toBe(firstDialog)
    expect(dialog?.closest('.grm-desktop-collections__overlay')).not.toBe(foreign.overlay)
    const cancelButton = dialog?.querySelector<HTMLButtonElement>(
      '.grm-desktop-collections__dialog-footer .grm-desktop-collections__secondary-action'
    )
    expect(cancelButton).not.toBeNull()
    await ownedDialogWrapper(cancelButton).trigger('click')
    await nextTick()
    expect(dialogElement()).toBeNull()
    expect(foreign.overlay.isConnected).toBe(true)

    const cancelledDialog = dialog
    await headerAction.trigger('click')
    await nextTick()
    dialog = dialogElement()
    expect(dialog).not.toBeNull()
    expect(dialog).not.toBe(cancelledDialog)
    cleanupMountedCollections()
    expect(dialog?.isConnected).toBe(false)
    expect(dialogElement()).toBeNull()
    expect(wrapper.element.isConnected).toBe(false)
    expect(Array.from(document.body.querySelectorAll('.grm-desktop-collections__overlay')))
      .toEqual([foreign.overlay])
    expect(foreign.overlay.isConnected).toBe(true)
    expect(foreign.dialog.isConnected).toBe(true)
  })

  it('observes same-millisecond clear suppression and a newer successful click', async () => {
    const foreign = addForeignCollectionsDialog()
    const wrapper = await mountCollections()
    const headerAction = wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__primary-action')
    await headerAction.trigger('click')
    await nextTick()

    const dialog = dialogElement()
    if (!dialog) throw new Error('Owned collections dialog is missing')
    const overlay = dialog.closest<HTMLElement>('.grm-desktop-collections__overlay')
    if (!overlay || overlay === foreign.overlay) throw new Error('Current dialog does not own its overlay')
    const videoSelector = wrapper.findComponent({ name: 'VideoSelector' })
    if (!videoSelector.exists()) throw new Error('VideoSelector child is missing')
    const videoItem = dialog.querySelector<HTMLElement>('.video-item')
    if (!videoItem || videoItem === foreign.videoItem) throw new Error('Owned video item is missing')
    await ownedDialogWrapper(videoItem).trigger('click')
    await nextTick()

    const clearButton = dialog.querySelector<HTMLButtonElement>('.btn-clear')
    if (!clearButton || clearButton === foreign.clearButton) throw new Error('Owned clear button is missing')
    const vueInvokerSymbol = Object.getOwnPropertySymbols(clearButton)
      .find(symbol => symbol.description === '_vei')
    const vueInvokers = vueInvokerSymbol
      ? Reflect.get(clearButton, vueInvokerSymbol) as Record<string, { attached?: number }> | undefined
      : undefined
    const clearHandlerAttachedAt = vueInvokers?.onClick?.attached
    if (typeof clearHandlerAttachedAt !== 'number') {
      throw new Error('Vue clear handler attachment timestamp is unavailable')
    }

    const form = dialog.querySelector<HTMLFormElement>('form')
    if (!form) throw new Error('Owned collection form is missing')
    const eventTimestampsAtOverlay: Array<number | undefined> = []
    const eventTimestampsAfterCapture: Array<number | undefined> = []
    const defaultPreventedAfterCapture: boolean[] = []
    const readTimestamp = (event: Event) => (event as Event & { _vts?: number })._vts
    const observeBeforeFormCapture = (event: Event) => {
      eventTimestampsAtOverlay.push(readTimestamp(event))
    }
    const observeAfterFormCapture = (event: Event) => {
      eventTimestampsAfterCapture.push(readTimestamp(event))
      defaultPreventedAfterCapture.push(event.defaultPrevented)
    }
    const originalDateNow = Date.now
    const clearControl = ownedDialogWrapper(clearButton)
    const emittedBefore = videoSelector.emitted('update:selectedVideos')?.length ?? 0
    const countBefore = dialog.querySelector('.selected-count')?.textContent ?? null
    let emittedAfterSameMillisecond = emittedBefore
    let countAfterSameMillisecond = countBefore
    let emittedAfterNewerClick = emittedBefore
    let countAfterNewerClick = countBefore
    let restoreDateNow: (() => void) | undefined
    try {
      overlay.addEventListener('click', observeBeforeFormCapture, true)
      form.addEventListener('click', observeAfterFormCapture, true)
      const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(originalDateNow)
      restoreDateNow = () => dateNowSpy.mockRestore()
      dateNowSpy.mockImplementationOnce(() => clearHandlerAttachedAt - 1)
      await clearControl.trigger('click')
      await nextTick()
      emittedAfterSameMillisecond = videoSelector.emitted('update:selectedVideos')?.length ?? 0
      countAfterSameMillisecond = dialog.querySelector('.selected-count')?.textContent ?? null

      await clearControl.trigger('click')
      await nextTick()
      emittedAfterNewerClick = videoSelector.emitted('update:selectedVideos')?.length ?? 0
      countAfterNewerClick = dialog.querySelector('.selected-count')?.textContent ?? null
    } finally {
      restoreDateNow?.()
      form.removeEventListener('click', observeAfterFormCapture, true)
      overlay.removeEventListener('click', observeBeforeFormCapture, true)
    }

    const ownedDialogBeforeCleanup = dialogElement()
    cleanupMountedCollections()
    const remainingOverlays = Array.from(document.body.querySelectorAll('.grm-desktop-collections__overlay'))
    const observation = {
      clearHandlerAttachedAt,
      eventTimestampsAtOverlay,
      eventTimestampsAfterCapture,
      defaultPreventedAfterCapture,
      sameMillisecondTimestampMatchesAttachment:
        eventTimestampsAfterCapture[0] === clearHandlerAttachedAt,
      newerTimestampExceedsAttachment:
        typeof eventTimestampsAfterCapture[1] === 'number' &&
        eventTimestampsAfterCapture[1] > clearHandlerAttachedAt,
      emittedBefore,
      emittedAfterSameMillisecond,
      emittedAfterNewerClick,
      countBefore,
      countAfterSameMillisecond,
      countAfterNewerClick,
      foreignClearClicks: foreign.clicks.clear,
      saveCalls: collectionsBoundary.saveCollections.mock.calls.length,
      dateNowRestored: Date.now === originalDateNow,
      ownedDialogConnectedAfterCleanup: ownedDialogBeforeCleanup?.isConnected ?? null,
      currentDialogAfterCleanup: dialogElement(),
      onlyForeignOverlayAfterCleanup: remainingOverlays.length === 1 && remainingOverlays[0] === foreign.overlay,
      foreignOverlayConnectedAfterCleanup: foreign.overlay.isConnected,
      foreignDialogConnectedAfterCleanup: foreign.dialog.isConnected,
    }
    expect(observation).toMatchObject({
      clearHandlerAttachedAt: expect.any(Number),
      eventTimestampsAtOverlay: [clearHandlerAttachedAt, expect.any(Number)],
      eventTimestampsAfterCapture: [clearHandlerAttachedAt, expect.any(Number)],
      defaultPreventedAfterCapture: [expect.any(Boolean), true],
      sameMillisecondTimestampMatchesAttachment: true,
      newerTimestampExceedsAttachment: true,
      emittedBefore: 1,
      emittedAfterSameMillisecond: 1,
      emittedAfterNewerClick: 2,
      countBefore: '已选择 1 个视频',
      countAfterSameMillisecond: '已选择 1 个视频',
      countAfterNewerClick: '已选择 0 个视频',
      foreignClearClicks: 0,
      saveCalls: 0,
      dateNowRestored: true,
      ownedDialogConnectedAfterCleanup: false,
      currentDialogAfterCleanup: null,
      onlyForeignOverlayAfterCleanup: true,
      foreignOverlayConnectedAfterCleanup: true,
      foreignDialogConnectedAfterCleanup: true,
    })
  })
})
