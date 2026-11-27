import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ResourceLibraryContextContent from '../components/resource-library/ResourceLibraryContextContent.vue'
import AvailabilityHint from '../components/resource-library/AvailabilityHint.vue'
import i18n, { setLanguage } from '../locales'
import type { ResolveResult, StorageBinding } from '../types/storageBinding'

type ResourceLibraryContextProps = InstanceType<typeof ResourceLibraryContextContent>['$props']

const DetailPanelStub = {
  props: ['visible', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite'],
  emits: ['close', 'action', 'tag-click'],
  template: '<div data-testid="resource-context-detail-panel"><slot name="availability" /><slot name="extra" /></div>',
}

const AppIconStub = {
  props: ['name', 'decorative', 'size'],
  template: '<span class="app-icon-stub" />',
}

function makeBinding(): StorageBinding {
  return {
    version: 1,
    stableId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    identitySource: 'volume-guid',
    identityReliable: true,
    relativePath: 'media/a.mp4',
    entryKind: 'file',
    originalDriveLetter: 'D:',
    volumeLabelHint: '移动硬盘',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  }
}

function makeProps(resourceId = 'a', resourcePath = 'C:/media/a.mp4'): ResourceLibraryContextProps {
  return {
    selectedItem: { id: resourceId, resourceType: 'video', name: '资源 ' + resourceId, resourcePath },
    detailPanelType: 'video',
    isRunning: false,
    visible: true,
    reference: { resourceId, resourceType: 'video', pageId: 'videos' },
    parentFolderId: null,
    onUpdateResource: vi.fn(async () => undefined),
    onToggleFavorite: vi.fn(),
  }
}

function installApi(resolveResourcePath: (...args: [StorageBinding | null, string | undefined, boolean]) => Promise<unknown>): void {
  vi.stubGlobal('electronAPI', {
    resolveResourcePath,
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function mountContext(props: ResourceLibraryContextProps) {
  return mount(ResourceLibraryContextContent, {
    props,
    global: {
      plugins: [i18n],
      stubs: { DetailPanel: DetailPanelStub, AppIcon: AppIconStub },
    },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  setLanguage('zh-CN')
})

describe('Round 23D resource detail availability projection', () => {
  beforeEach(() => {
    setLanguage('zh-CN')
  })

  it('mounts one shared probe for the current detail and passes the real path', async () => {
    const resolveResourcePath = vi.fn(async (): Promise<ResolveResult> => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: 'C:/resolved/a.mp4',
    }))
    installApi(resolveResourcePath)
    const wrapper = mountContext(makeProps())
    await flushPromises()

    expect(resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(resolveResourcePath).toHaveBeenCalledWith(null, 'C:/media/a.mp4', false)
    expect(wrapper.find('[data-testid="resource-library-availability"]').attributes('data-status')).toBe('available')
    wrapper.unmount()
  })

  it('uses known availability directly and shows no extra probe', async () => {
    const resolveResourcePath = vi.fn(async (): Promise<ResolveResult> => ({
      success: true,
      status: 'AVAILABLE',
      resolvedPath: 'C:/ignored',
    }))
    const props = makeProps()
    const item = props.selectedItem
    if (typeof item !== 'object' || item === null) throw new Error('missing selected item')
    Reflect.set(item, 'availability', 'missing')
    installApi(resolveResourcePath)
    const wrapper = mountContext(props)
    await flushPromises()

    expect(resolveResourcePath).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="resource-library-availability"]').attributes('data-status')).toBe('missing')
    wrapper.unmount()
  })

  it('isolates late A results after selecting B and disposes on unmount', async () => {
    let resolveA = (_value: ResolveResult): void => undefined
    const promiseA = new Promise<ResolveResult>(resolve => { resolveA = resolve })
    const resolveResourcePath = vi.fn((...args: [StorageBinding | null, string | undefined, boolean]): Promise<unknown> =>
      args[1] === 'C:/media/a.mp4'
        ? promiseA
        : Promise.resolve({ success: true, status: 'RESOURCE_NOT_FOUND', binding: null }))
    installApi(resolveResourcePath)
    const wrapper = mountContext(makeProps('a', 'C:/media/a.mp4'))
    await flushPromises()

    await wrapper.setProps(makeProps('b', 'C:/media/b.mp4'))
    await flushPromises()
    expect(wrapper.find('[data-testid="resource-library-availability"]').attributes('data-status')).toBe('missing')
    resolveA({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/late/a.mp4' })
    await flushPromises()
    expect(wrapper.find('[data-testid="resource-library-availability"]').attributes('data-status')).toBe('missing')

    wrapper.unmount()
    expect(resolveResourcePath).toHaveBeenCalledTimes(2)
  })

  it('disposes the same probe when unmounted while pending and rejects its late result', async () => {
    let resolveA = (_value: ResolveResult): void => undefined
    const promiseA = new Promise<ResolveResult>(resolve => { resolveA = resolve })
    const resolveResourcePath = vi.fn(async (): Promise<ResolveResult> => promiseA)
    installApi(resolveResourcePath)
    const wrapper = mountContext(makeProps('a', 'C:/media/a.mp4'))
    await flushPromises()

    expect(resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="resource-library-availability"]').attributes('data-status')).toBe('probing')

    const probe = Reflect.get(wrapper.vm, 'availabilityProbe')
    if (!isRecord(probe)) throw new Error('availability probe was not exposed by the rendered component')
    const disposeMember = Reflect.get(probe, 'dispose')
    if (typeof disposeMember !== 'function') throw new Error('availability probe dispose was not exposed')
    const disposeSpy = vi.fn(() => { disposeMember() })
    Reflect.set(probe, 'dispose', disposeSpy)
    const statusRef = Reflect.get(probe, 'status')
    if (!isRecord(statusRef)) throw new Error('availability probe status was not exposed')

    wrapper.unmount()
    expect(disposeSpy).toHaveBeenCalledTimes(1)

    resolveA({ success: true, status: 'AVAILABLE', resolvedPath: 'C:/late/a.mp4' })
    await flushPromises()

    expect(resolveResourcePath).toHaveBeenCalledTimes(1)
    expect(Reflect.get(statusRef, 'value')).toBe('unknown')
  })

  it('shows a correct binding-derived hardware hint without exposing resolvedPath', async () => {
    const resolveResourcePath = vi.fn(async (): Promise<ResolveResult> => ({
      success: true,
      status: 'DRIVE_NOT_CONNECTED',
      binding: makeBinding(),
    }))
    const props = makeProps()
    const selectedItem = props.selectedItem
    if (typeof selectedItem !== 'object' || selectedItem === null) throw new Error('missing selected item')
    Reflect.set(selectedItem, 'storageBinding', makeBinding())
    installApi(resolveResourcePath)
    const wrapper = mountContext(props)
    await flushPromises()

    const hint = wrapper.find('[data-testid="resource-library-availability"]')
    expect(hint.text()).toContain('移动硬盘')
    expect(hint.text()).not.toContain('C:/resolved')
    expect('resolvedPath' in selectedItem).toBe(false)
    wrapper.unmount()
  })

  it('AvailabilityHint is pure display and emits a typed redetect event', async () => {
    const wrapper = mount(AvailabilityHint, {
      props: {
        status: 'missing',
        probing: false,
        driveHint: null,
        canRedetect: true,
        displayMessage: '文件缺失',
      },
      global: { plugins: [i18n], stubs: { AppIcon: AppIconStub } },
    })

    await wrapper.find('[data-testid="resource-library-availability-redetect"]').trigger('click')
    expect(wrapper.emitted('redetect')).toHaveLength(1)
    wrapper.unmount()
  })
})
