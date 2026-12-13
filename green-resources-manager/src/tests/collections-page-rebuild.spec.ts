import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'

const collectionsBoundary = vi.hoisted(() => ({
  loadCollections: vi.fn(),
  saveCollections: vi.fn(),
  loadVideos: vi.fn(),
  videos: [] as Array<{ id: string; name: string; thumbnail?: string }>,
}))

vi.mock('../utils/VideoManager.ts', () => ({
  default: class VideoManagerMock {
    async loadVideos() { await collectionsBoundary.loadVideos() }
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
import MediaGroupDetailPanel from '../components/MediaGroupDetailPanel.vue'
import i18n from '../locales'
import { onRendererEvent } from '../services/rendererEventBus'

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
  collectionsBoundary.loadVideos.mockReset().mockResolvedValue(undefined)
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
    expect(wrapper.findAll('.grm-desktop-collections__primary-action')).toHaveLength(1)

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

  it('routes package import through the smart-import event and keeps video collection creation secondary', async () => {
    const openSmartImport = vi.fn()
    const unsubscribe = onRendererEvent('collections-open-smart-package-import', openSmartImport)
    const wrapper = await mountCollections()

    try {
      const primaryAction = wrapper.get('.grm-desktop-collections__primary-action')
      expect(primaryAction.text()).toContain(translated('collections.importPackages'))
      await primaryAction.trigger('click')
      expect(openSmartImport).toHaveBeenCalledOnce()
      expect(openSmartImport).toHaveBeenCalledWith(undefined)

      const secondaryAction = wrapper.findAll('.grm-desktop-collections__secondary-action')
        .find(button => button.text().includes(translated('collections.addVideoCollection')))
      expect(secondaryAction).toBeTruthy()
      await secondaryAction!.trigger('click')
      expect(dialogElement()).not.toBeNull()
    } finally {
      unsubscribe()
    }
  })

  it('waits for the legacy snapshot before opening or writing, then preserves it in the next save', async () => {
    type LegacyCollectionFixture = {
      id: string; name: string; series: string; description: string; tags: string[]; actors: string[]; videoIds: string[]; thumbnail: string;
    }
    let resolveCollections!: (value: LegacyCollectionFixture[]) => void
    const pendingCollections = new Promise<LegacyCollectionFixture[]>(resolve => { resolveCollections = resolve })
    const existing = {
      id: 'existing-collection', name: 'Existing collection', series: '', description: '',
      tags: [], actors: [], videoIds: ['video-1'], thumbnail: '',
    }
    collectionsBoundary.loadCollections.mockReturnValueOnce(pendingCollections)
    const wrapper = await mountCollections()
    const importAction = wrapper.get('.grm-desktop-collections__primary-action')
    const addAction = wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__secondary-action')

    expect(importAction.attributes('disabled')).toBeUndefined()
    expect(addAction.attributes('disabled')).toBeDefined()
    expect(wrapper.find('.grm-desktop-collections__legacy-loading').text())
      .toBe(translated('collections.legacyCollectionsLoading'))
    await addAction.trigger('click')
    expect(dialogElement()).toBeNull()
    const vm = wrapper.vm as any
    vm.newCollection.name = 'Premature write'
    await vm.addCollection()
    expect(collectionsBoundary.saveCollections).not.toHaveBeenCalled()

    resolveCollections([existing])
    await flushPromises()
    expect(addAction.attributes('disabled')).toBeUndefined()
    expect(wrapper.findAll('.grm-desktop-collections__title').map(title => title.text()))
      .toContain('Existing collection')
    await addAction.trigger('click')
    setFieldValue(fieldControl('name'), 'New collection')
    const createButton = dialogElement()?.querySelector<HTMLButtonElement>(
      '.grm-desktop-collections__dialog-footer .grm-desktop-collections__primary-action',
    )
    await ownedDialogWrapper(createButton ?? null).trigger('click')
    await flushPromises()

    expect(collectionsBoundary.saveCollections).toHaveBeenCalledOnce()
    expect(collectionsBoundary.saveCollections.mock.calls[0][0]).toEqual(expect.arrayContaining([
      existing,
      expect.objectContaining({ name: 'New collection' }),
    ]))
  })

  it.each(['pending', 'failed'] as const)('loads legacy rows independently when video loading is %s', async status => {
    const existing = {
      id: `video-${status}-existing`, name: `Collection with ${status} videos`, series: '', description: '',
      tags: [], actors: [], videoIds: ['unavailable-video'], thumbnail: '',
    }
    collectionsBoundary.loadCollections.mockResolvedValueOnce([existing])
    let resolveVideos: (() => void) | null = null
    if (status === 'pending') {
      collectionsBoundary.loadVideos.mockReturnValueOnce(new Promise<void>(resolve => { resolveVideos = resolve }))
    } else {
      collectionsBoundary.loadVideos.mockRejectedValueOnce(new Error('Synthetic video read failure'))
    }

    const wrapper = await mountCollections()

    expect(wrapper.findAll('.grm-desktop-collections__title').map(title => title.text()))
      .toContain(existing.name)
    expect(wrapper.find('.grm-desktop-collections__legacy-loading').exists()).toBe(false)
    resolveVideos?.()
  })

  it('shows legacy read failures without enabling the destructive empty-state flow', async () => {
    collectionsBoundary.loadCollections.mockRejectedValueOnce(new Error('Synthetic old collection read failure'))

    const wrapper = await mountCollections()

    expect(wrapper.get('.grm-desktop-collections__legacy-load-error').text())
      .toBe(translated('collections.legacyCollectionsLoadFailed'))
    expect(wrapper.find('.grm-desktop-collections__empty-state').exists()).toBe(false)
    expect(wrapper.find('.grm-desktop-collections__grid--legacy').exists()).toBe(false)
    expect(wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__secondary-action').attributes('disabled'))
      .toBeDefined()
    expect(wrapper.get('.grm-desktop-collections__primary-action').attributes('disabled')).toBeUndefined()
    expect(collectionsBoundary.saveCollections).not.toHaveBeenCalled()
  })

  it('keeps loaded legacy rows visible during modern catalog loading and hides the ambiguous empty state on gallery failure', async () => {
    const existing = {
      id: 'legacy-during-gallery-load', name: 'Loaded while gallery loads', series: '', description: '',
      tags: [], actors: [], videoIds: [], thumbnail: '',
    }
    collectionsBoundary.loadCollections.mockResolvedValueOnce([existing])
    let resolveGallery!: (value: { ok: true; data: { total: number; groups: [] } }) => void
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        selectImageFile: selectImageFileMock,
        mediaGroupListGallery: vi.fn(() => new Promise(resolve => { resolveGallery = resolve })),
      },
    })

    const wrapper = await mountCollections()
    expect(wrapper.find('.grm-desktop-collections__gallery-state[role="status"]').exists()).toBe(true)
    expect(wrapper.findAll('.grm-desktop-collections__title').map(title => title.text())).toContain(existing.name)

    resolveGallery({ ok: true, data: { total: 0, groups: [] } })
    await flushPromises()
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { selectImageFile: selectImageFileMock, mediaGroupListGallery: vi.fn().mockResolvedValue({ ok: false }) },
    })
    const retry = (wrapper.vm as any).loadMediaGroups()
    await retry
    await nextTick()

    expect(wrapper.find('.grm-desktop-collections__gallery-state[role="alert"]').exists()).toBe(true)
    expect(wrapper.find('.grm-desktop-collections__empty-state').exists()).toBe(false)
    expect(wrapper.findAll('.grm-desktop-collections__title').map(title => title.text())).toContain(existing.name)
  })

  it('searches full creator names even if gallery resource metadata is shortened', async () => {
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        selectImageFile: selectImageFileMock,
        mediaGroupListGallery: vi.fn(async () => ({ ok: true, data: {
          total: 1,
          groups: [{
            id: 'full-creator-group', pageId: 'images', canonicalGroupKey: 'full-creator-key',
            displayName: 'Package', creatorName: 'Creator Full Name', version: 1, createdAt: '', updatedAt: '',
            memberCount: 1, creators: ['Creator Full'], counts: { image: 1, gif: 0, video: 0, total: 1 }, cover: null,
          }],
        } })),
      },
    })

    const wrapper = await mountCollections()
    await wrapper.get('#media-group-search').setValue('Name')

    expect(wrapper.findAll('.grm-desktop-collections__creator-chips button').map(button => button.text()))
      .toContain('Creator Full Name')
    expect(wrapper.findAll('.grm-desktop-collections__media-group-card')).toHaveLength(1)

    const search = wrapper.get<HTMLInputElement>('#media-group-search')
    await search.setValue('no matching package')
    expect(wrapper.findAll('.grm-desktop-collections__media-group-card')).toHaveLength(0)
    await wrapper.get('.app-search-field__clear').trigger('click')
    expect(search.element.value).toBe('')
    expect(wrapper.findAll('.grm-desktop-collections__media-group-card')).toHaveLength(1)
  })

  it('does not render a creator chip for a blank group creator name', async () => {
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        selectImageFile: selectImageFileMock,
        mediaGroupListGallery: vi.fn(async () => ({ ok: true, data: {
          total: 1,
          groups: [{
            id: 'no-creator-group', pageId: 'images', canonicalGroupKey: 'no-creator-key',
            displayName: 'Package without creator', creatorName: '', version: 1, createdAt: '', updatedAt: '',
            memberCount: 1, creators: [], counts: { image: 1, gif: 0, video: 0, total: 1 }, cover: null,
          }],
        } })),
      },
    })

    const wrapper = await mountCollections()

    expect(wrapper.findAll('.grm-desktop-collections__creator-chips button').map(button => button.text()))
      .toEqual([translated('collections.allCreators')])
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

  it('hides the legacy empty section when modern groups exist and preserves loaded legacy collections beside them', async () => {
    collectionsBoundary.loadCollections.mockResolvedValueOnce([{
      id: 'legacy-kept', name: 'Existing video collection', series: '', description: '',
      tags: [], actors: [], videoIds: ['video-1'], thumbnail: '',
    }])
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        selectImageFile: selectImageFileMock,
        mediaGroupListGallery: vi.fn(async () => ({ ok: true, data: {
          total: 1,
          groups: [{
            id: 'modern-group', pageId: 'single-image', canonicalGroupKey: 'modern-key',
            displayName: 'Modern package', creatorName: '', version: 1, createdAt: '', updatedAt: '',
            memberCount: 1, creators: [], counts: { image: 1, gif: 0, video: 0, total: 1 }, cover: null,
          }],
        } })),
      },
    })

    const wrapper = await mountCollections()

    expect(wrapper.find('.grm-desktop-collections__empty-state').exists()).toBe(false)
    expect(wrapper.get('.grm-desktop-collections__legacy-header').text()).toContain('1')
    expect(wrapper.findAll('.grm-desktop-collections__title').map(title => title.text()))
      .toEqual(['Modern package', 'Existing video collection'])
  })

  it('does not show the legacy empty invitation while modern groups are still loading', async () => {
    let resolveGallery!: (value: { ok: true; data: { total: number; groups: [] } }) => void
    const galleryLoad = new Promise<{ ok: true; data: { total: number; groups: [] } }>(resolve => {
      resolveGallery = resolve
    })
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { selectImageFile: selectImageFileMock, mediaGroupListGallery: vi.fn(() => galleryLoad) },
    })

    const wrapper = await mountCollections()
    expect(wrapper.find('.grm-desktop-collections__gallery-state[role="status"]').exists()).toBe(true)
    expect(wrapper.find('.grm-desktop-collections__empty-state').exists()).toBe(false)

    resolveGallery({ ok: true, data: { total: 0, groups: [] } })
    await flushPromises()
    expect(wrapper.find('.grm-desktop-collections__empty-state').exists()).toBe(true)
  })

  it('pages the full all-media catalog, filters creator chips, shows exact media counts, and opens the read-only detail panel', async () => {
    const groups = Array.from({ length: 205 }, (_, index) => ({
      id: `gallery-group-${index}`,
      pageId: index % 2 === 0 ? 'videos' : 'images',
      canonicalGroupKey: `gallery-key-${index}`,
      displayName: `Package ${index}`,
      creatorName: `Creator ${index % 2}`,
      version: 1,
      createdAt: '',
      updatedAt: '',
      memberCount: 3,
      creators: [`Creator ${index % 2}`],
      counts: { image: 7, gif: 2, video: 3, total: 12 },
      cover: index === 0 ? {
        resourceType: 'singleImage', resourceId: 'cover-resource', pageId: 'single-image',
        name: 'Trusted cover', resourcePath: 'C:\\media\\cover.gif',
        sourcePath: 'C:\\covers\\package.png', coverPath: 'C:\\covers\\package.png',
      } : null,
    }))
    const listGallery = vi.fn(async ({ limit, offset }: { limit: number; offset: number }) => ({
      ok: true,
      data: { total: groups.length, groups: groups.slice(offset, offset + limit) },
    }))
    const readGroup = vi.fn(async ({ groupId }: { groupId: string }) => ({
      ok: true,
      data: { id: groupId, pageId: 'images', canonicalGroupKey: `key-${groupId}`, displayName: 'Package detail', version: 1, hasMain: true, members: [], createdAt: '', updatedAt: '' },
    }))
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { selectImageFile: selectImageFileMock, mediaGroupListGallery: listGallery, mediaGroupGet: readGroup },
    })

    const wrapper = await mountCollections()
    expect(listGallery.mock.calls.map(([query]) => query.offset)).toEqual([0, 100, 200])
    expect(wrapper.findAll('.grm-desktop-collections__media-group-card')).toHaveLength(205)
    expect(wrapper.find('.grm-desktop-collections__media-group-card').text()).toContain(
      translated('collections.stillCount', { count: 7 }),
    )
    expect(wrapper.find('.grm-desktop-collections__media-group-card').text()).toContain(
      translated('collections.gifCount', { count: 2 }),
    )
    expect(wrapper.find('.grm-desktop-collections__media-group-card').text()).toContain(
      translated('collections.videoCount', { count: 3 }),
    )

    const groupSearch = wrapper.get('#media-group-search')
    await groupSearch.setValue('Creator 1')
    const creatorChip = wrapper.findAll('.grm-desktop-collections__creator-chips button').find(button => button.text() === 'Creator 1')
    if (!creatorChip) throw new Error('Searchable creator chip was not rendered')
    await creatorChip.trigger('click')
    expect(wrapper.findAll('.grm-desktop-collections__media-group-card')).toHaveLength(102)

    await wrapper.find('.grm-desktop-collections__media-group-card').trigger('click')
    await flushPromises()
    expect(readGroup).toHaveBeenCalledWith({ groupId: 'gallery-group-1' })
    const panel = wrapper.findComponent(MediaGroupDetailPanel)
    expect(panel.props('visible')).toBe(true)
    expect(panel.props('editable')).toBe(false)
  })

  it('coalesces collection catalog refresh events and unsubscribes when leaving the view', async () => {
    let notifyChanged: ((payload: unknown) => void) | null = null
    const unsubscribe = vi.fn()
    let revision = 0
    const listGallery = vi.fn(async ({ limit, offset }: { limit: number; offset: number }) => {
      const groups = revision === 0 ? [] : [{
        id: 'created-from-overlay', pageId: 'single-image', canonicalGroupKey: 'created-key',
        displayName: 'Created package', creatorName: '', version: 1, createdAt: '', updatedAt: '',
        memberCount: 1, creators: [], counts: { image: 1, gif: 0, video: 0, total: 1 }, cover: null,
      }]
      return { ok: true as const, data: { total: groups.length, groups: groups.slice(offset, offset + limit) } }
    })
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        selectImageFile: selectImageFileMock,
        mediaGroupListGallery: listGallery,
        onMediaGroupsChanged: (callback: (payload: unknown) => void) => {
          notifyChanged = callback
          return unsubscribe
        },
      },
    })

    const wrapper = await mountCollections()
    expect(listGallery).toHaveBeenCalledTimes(1)
    if (!notifyChanged) throw new Error('Collections did not subscribe to media-group changes')
    revision = 1
    notifyChanged({ changeType: 'created' })
    notifyChanged({ changeType: 'updated' })
    notifyChanged({ changeType: 'created' })
    await new Promise(resolve => setTimeout(resolve, 60))
    await flushPromises()

    expect(listGallery).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.grm-desktop-collections__media-group-card').text()).toContain('Created package')
    wrapper.unmount()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('keeps the latest clicked package selected when an earlier detail read resolves later', async () => {
    let resolveA!: (value: { ok: true; data: MediaGroupDataFixture }) => void
    let resolveB!: (value: { ok: true; data: MediaGroupDataFixture }) => void
    type MediaGroupDataFixture = {
      id: string; pageId: string; canonicalGroupKey: string; displayName: string; version: number;
      hasMain: boolean; members: []; createdAt: string; updatedAt: string;
    }
    const deferredA = new Promise<{ ok: true; data: MediaGroupDataFixture }>(resolve => { resolveA = resolve })
    const deferredB = new Promise<{ ok: true; data: MediaGroupDataFixture }>(resolve => { resolveB = resolve })
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        selectImageFile: selectImageFileMock,
        mediaGroupListGallery: vi.fn(async () => ({ ok: true, data: { groups: [], total: 0 } })),
        mediaGroupGet: vi.fn(({ groupId }: { groupId: string }) => groupId === 'group-a' ? deferredA : deferredB),
      },
    })
    const wrapper = await mountCollections()
    const vm = wrapper.vm as unknown as { openMediaGroup: (summary: { id: string }) => Promise<void> }
    const openA = vm.openMediaGroup({ id: 'group-a' })
    const openB = vm.openMediaGroup({ id: 'group-b' })
    resolveB({ ok: true, data: { id: 'group-b', pageId: 'images', canonicalGroupKey: 'b', displayName: 'Package B', version: 1, hasMain: true, members: [], createdAt: '', updatedAt: '' } })
    await openB
    resolveA({ ok: true, data: { id: 'group-a', pageId: 'images', canonicalGroupKey: 'a', displayName: 'Package A', version: 1, hasMain: true, members: [], createdAt: '', updatedAt: '' } })
    await openA
    await flushPromises()
    expect(wrapper.findComponent(MediaGroupDetailPanel).props('group')).toMatchObject({ id: 'group-b', displayName: 'Package B' })
  })

  it('keeps keyboard focus inside the dialog and restores the header trigger after close and backdrop clicks', async () => {
    const wrapper = await mountCollections()
    const headerAction = wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__secondary-action')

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
    await wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__secondary-action').trigger('click')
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
            const diagnosticDir = mkdtempSync(resolve(tmpdir(), 'grm-collections-diagnostic-'))
            const diagnosticPath = resolve(diagnosticDir, 'collections-clear-diagnostic.json')
            writeFileSync(diagnosticPath, `${JSON.stringify(diagnostic)}\n`, {
              encoding: 'utf8',
              flag: 'wx',
            })
            process.stderr.write(`[GRM_COLLECTION_DIAGNOSTIC_FILE] ${diagnosticPath}\n`)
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
    expect(document.activeElement).toBe(wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__secondary-action').element)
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
    const headerAction = wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__secondary-action')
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
    const headerAction = wrapper.get('.grm-desktop-collections__toolbar .grm-desktop-collections__secondary-action')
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

it('manages legacy collections through card actions and only publishes confirmed metadata writes', async () => {
  const empty = { id: 'legacy-empty', name: 'Empty', videoIds: [] }
  const populated = { id: 'legacy-full', name: 'Full', videoIds: ['video-2', 'missing'], actors: ['Actor, Jr.'], extra: 'preserve' }
  collectionsBoundary.videos.push({ id: 'video-2', name: 'Second video' })
  collectionsBoundary.loadCollections.mockResolvedValue([empty, populated])
  const wrapper = await mountCollections()
  const cards = wrapper.findAll('.grm-desktop-collections__legacy-tile')
  const action = async (key: string) => {
    const button = Array.from(document.querySelectorAll<HTMLButtonElement>('.fun-context-item'))
      .find(candidate => candidate.textContent?.trim() === translated('collections.' + key))
    expect(button).toBeDefined()
    button!.click()
    await flushPromises()
  }
  const dialogButton = (key: string) => ownedDialogWrapper(
    Array.from(dialogElement()!.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent?.trim() === translated(key)) ?? null
  )

  await cards[0].get('.grm-desktop-collections__legacy-open').trigger('click')
  expect(dialogElement()?.textContent).toContain(translated('collections.noLegacyMembers'))
  await dialogButton('common.close').trigger('click')

  await cards[1].trigger('contextmenu', { clientX: 100, clientY: 100 })
  await action('openLegacyCollection')
  expect(dialogElement()?.textContent).toContain('Second video')
  expect(dialogElement()?.textContent).toContain(translated('collections.unavailable'))
  await dialogButton('common.close').trigger('click')

  await cards[1].get('.grm-desktop-collections__legacy-more').trigger('click')
  await action('editLegacyCollection')
  setFieldValue(fieldControl('name'), 'Renamed')
  const selector = Array.from(dialogElement()!.querySelectorAll<HTMLButtonElement>('button.video-item'))
  await ownedDialogWrapper(selector[0]).trigger('click')
  await ownedDialogWrapper(selector[1]).trigger('click')
  collectionsBoundary.saveCollections.mockResolvedValueOnce(false)
  await dialogButton('common.save').trigger('click')
  await flushPromises()
  expect(dialogElement()?.querySelector('[role="alert"]')).toBeTruthy()
  expect(fieldControl('name').value).toBe('Renamed')
  expect(cards[1].text()).toContain('Full')
  await dialogButton('common.save').trigger('click')
  await flushPromises()
  const renamed = { ...populated, name: 'Renamed', videoIds: ['missing', 'video-1'] }
  expect(collectionsBoundary.saveCollections.mock.lastCall?.[0]).toEqual([
    empty, expect.objectContaining(renamed),
  ])
  expect(cards[1].text()).toContain('Renamed')

  await cards[0].get('.grm-desktop-collections__legacy-more').trigger('click')
  await action('deleteLegacyCollection')
  await dialogButton('common.cancel').trigger('click')
  expect(collectionsBoundary.saveCollections).toHaveBeenCalledTimes(2)

  await cards[0].get('.grm-desktop-collections__legacy-more').trigger('click')
  await action('deleteLegacyCollection')
  collectionsBoundary.saveCollections.mockResolvedValueOnce(false)
  await dialogButton('common.delete').trigger('click')
  await flushPromises()
  expect(dialogElement()?.querySelector('[role="alert"]')).toBeTruthy()
  expect(cards[0].text()).toContain('Empty')

  let confirmWrite!: (saved: boolean) => void
  collectionsBoundary.saveCollections.mockImplementationOnce(candidate => new Promise(resolve => {
    confirmWrite = saved => {
      if (saved) collectionsBoundary.loadCollections.mockResolvedValue(candidate)
      resolve(saved)
    }
  }))
  await dialogButton('common.delete').trigger('click')
  await dialogButton('common.delete').trigger('click')
  expect(collectionsBoundary.saveCollections).toHaveBeenCalledTimes(4)
  expect(cards[0].text()).toContain('Empty')
  confirmWrite(true)
  await flushPromises()
  expect(collectionsBoundary.saveCollections.mock.lastCall?.[0]).toEqual([expect.objectContaining(renamed)])
  expect(wrapper.findAll('.grm-desktop-collections__legacy-tile')).toHaveLength(1)
  expect(dialogElement()).toBeNull()
  expect(collectionsBoundary.videos.map(video => video.id)).toEqual(['video-1', 'video-2'])
  const reopened = await mountCollections()
  expect(reopened.findAll('.grm-desktop-collections__legacy-tile').map(card => card.text()))
    .toEqual([expect.stringContaining('Renamed')])
})
