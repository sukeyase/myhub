import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DossierImageSequence from '../components/dossier/DossierImageSequence.vue'
import ComicViewer from '../components/ComicViewer.vue'
import InsertDriveDialog from '../components/InsertDriveDialog.vue'
import { getInsertDriveDialogCoordinator, resetCoordinatorForTest } from '../services/InsertDriveDialogCoordinator'
import { registerInsertDriveDialog, unregisterInsertDriveDialog } from '../services/dialogRegistry'
import type { ResolveResult, StorageBinding } from '../types/storageBinding'
import type { DossierResourceItem } from '../types/dossiers'

const { guard, toast } = vi.hoisted(() => ({ guard: vi.fn(), toast: vi.fn() }))
vi.mock('../services/executeGuardedResourceAction', () => ({ executeGuardedResourceAction: guard }))
vi.mock('../utils/NotificationService', () => ({ default: { toast } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

function item(id: string, resourceType: DossierResourceItem['resourceType']): DossierResourceItem {
  return { id, name: id, resourceId: id, resourcePath: '/unresolved/' + id,
    entityKind: 'resource', resourceType, role: 'member', automatic: false, sortOrder: 0 }
}

function open(entries: DossierResourceItem[], chosen: DossierResourceItem) {
  return mount(DossierImageSequence, {
    props: { entries, selectedId: JSON.stringify(['resource', chosen.resourceType, chosen.resourceId]), scopeKey: 'original' },
    global: { stubs: { ComicViewer: true } },
  })
}

beforeEach(() => {
  guard.mockReset()
  toast.mockReset()
})

afterEach(() => {
  localStorage.removeItem('butter-manager-settings')
  vi.unstubAllGlobals()
})

describe('Dossier image sequence', () => {
  it('resolves the selected archive first and combines available images in gallery and archive order', async () => {
    const listImageFilesInArchive = vi.fn().mockResolvedValue({ success: true, files: ['1 #.png', '2.gif'] })
    const listImageFiles = vi.fn().mockResolvedValue({ success: true, files: ['/mounted/album/cover.webp'] })
    vi.stubGlobal('electronAPI', { listImageFilesInArchive, listImageFiles })
    guard.mockImplementation(async (resource, _, resolve) => {
      if (resource.id === 'offline.gif') throw new Error('OFFLINE')
      await resolve('/mounted/' + resource.id)
    })
    const chosen = item('archive.cbz', 'manga')
    const wrapper = open([item('still.png', 'singleImage'), item('offline.gif', 'singleImage'),
      item('video.mp4', 'video'), chosen, item('animated.gif', 'singleImage'), item('album', 'manga')], chosen)
    try {
      await flushPromises()
      expect(guard.mock.calls.map(([resource, , , options]) => [resource.id, options.allowDialog]))
        .toEqual([['archive.cbz', true], ['still.png', false], ['offline.gif', false], ['animated.gif', false], ['album', false]])
      expect(listImageFilesInArchive).toHaveBeenCalledWith('/mounted/archive.cbz')
      expect(listImageFiles).toHaveBeenCalledWith('/mounted/album')
      expect(wrapper.getComponent(ComicViewer).props()).toMatchObject({
        initialPageIndex: 1,
        pages: ['/mounted/still.png', 'archive:///mounted/archive.cbz#1%20%23.png',
          'archive:///mounted/archive.cbz#2.gif', '/mounted/animated.gif', '/mounted/album/cover.webp'],
      })
      expect(toast).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['scope change', 'disguise', 'unmount'])('ignores a pending archive read after %s', async (boundary) => {
    let complete!: (listing: { success: boolean; files: string[] }) => void
    const listImageFilesInArchive = vi.fn(() => new Promise<{ success: boolean; files: string[] }>(resolve => {
      complete = resolve
    }))
    vi.stubGlobal('electronAPI', { listImageFilesInArchive })
    guard.mockImplementation(async (_, __, resolve) => resolve('/mounted/archive.cbz'))
    const chosen = item('archive.cbz', 'manga')
    const wrapper = open([chosen, item('neighbor.png', 'singleImage')], chosen)
    await flushPromises()
    expect(listImageFilesInArchive).toHaveBeenCalledTimes(1)
    if (boundary === 'scope change') {
      await wrapper.setProps({ scopeKey: 'new', selectedId: '' })
    } else if (boundary === 'disguise') {
      localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
      window.dispatchEvent(new Event('disguise-mode-changed'))
    } else {
      wrapper.unmount()
    }
    try {
      complete({ success: true, files: ['private.png'] })
      await flushPromises()
      if (boundary !== 'unmount') expect(wrapper.findComponent(ComicViewer).exists()).toBe(false)
      expect(guard).toHaveBeenCalledTimes(1)
      expect(toast).not.toHaveBeenCalled()
    } finally {
      if (boundary !== 'unmount') wrapper.unmount()
    }
  })
})


describe('Dossier image sequence remount privacy', () => {
  const binding: StorageBinding = {
    version: 1, stableId: 'fixture', identitySource: 'volume-guid', identityReliable: true,
    relativePath: 'private.png', entryKind: 'file', originalDriveLetter: 'X:', volumeLabelHint: 'Private volume',
    createdAt: '', updatedAt: '',
  }

  it.each(['late offline after disguise', 'visible during disguise', 'visible during Escape', 'shared remount', 'remount'])(
    '%s', async boundary => {
      const actual = await vi.importActual<typeof import('../services/executeGuardedResourceAction')>(
        '../services/executeGuardedResourceAction',
      )
      guard.mockImplementation(actual.executeGuardedResourceAction)
      resetCoordinatorForTest()
      let complete!: (result: ResolveResult) => void
      const resolveResourcePath = vi.fn()
        .mockImplementationOnce(() => new Promise<ResolveResult>(resolve => { complete = resolve }))
        .mockResolvedValue({ success: true, status: 'AVAILABLE', resolvedPath: '/mounted/private.png' })
      const listStorageVolumes = vi.fn().mockResolvedValue({ success: true, data: [] })
      vi.stubGlobal('electronAPI', { resolveResourcePath, listStorageVolumes })
      const dialog = mount(InsertDriveDialog, { global: { mocks: { $t: (key: string) => key }, stubs: { AppIcon: true } } })
      const show = vi.spyOn(dialog.vm, 'show')
      registerInsertDriveDialog({
        show: options => dialog.vm.show(options),
        dismissOperation: operationId => dialog.vm.dismissOperation(operationId),
      })
      const chosen = { ...item('private.png', 'singleImage'), storageBinding: binding }
      const wrapper = open([chosen], chosen)
      try {
        const disguise = () => {
          localStorage.setItem('butter-manager-settings', JSON.stringify({ disguiseMode: true }))
          window.dispatchEvent(new StorageEvent('storage', { key: 'butter-manager-settings' }))
        }
        const coordinator = getInsertDriveDialogCoordinator()
        if (boundary === 'shared remount') {
          coordinator.requestDialog('shared-operation', 'singleImage:private.png', binding, async () => {})
          dialog.vm.show({ operationId: 'shared-operation', resourceName: chosen.name, binding })
        }
        if (boundary === 'late offline after disguise') disguise()
        complete({ success: true, status: 'DRIVE_NOT_CONNECTED', binding })
        await flushPromises()
        if (boundary === 'late offline after disguise') {
          expect(show).not.toHaveBeenCalled()
        } else {
          expect(dialog.text()).toContain('private.png')
          expect(dialog.text()).toContain('Private volume')
          if (boundary === 'remount') {
            listStorageVolumes.mockResolvedValue({ success: true, data: [{ stableId: binding.stableId, isReady: true }] })
            await dialog.get('.btn-primary').trigger('click')
            await flushPromises()
            expect(wrapper.getComponent(ComicViewer).props('pages')).toEqual(['/mounted/private.png'])
          } else if (boundary === 'visible during disguise' || boundary === 'shared remount') {
            disguise()
          } else {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
            expect(wrapper.emitted('close')).toHaveLength(1)
          }
        }
        await flushPromises()
        if (boundary === 'shared remount') {
          expect(dialog.get('[role=dialog]').attributes('data-operation-id')).toBe('shared-operation')
          expect(coordinator.requestDialog('unrelated', 'unrelated', binding, async () => {}).disposition).toBe('BUSY')
          await dialog.get('.dialog-actions button:last-child').trigger('click')
        }
        expect(dialog.find('[role=dialog]').exists()).toBe(false)
        if (boundary !== 'remount') {
          expect(wrapper.findComponent(ComicViewer).exists()).toBe(false)
          expect(toast).not.toHaveBeenCalled()
        }
        const next = coordinator.requestDialog('next-operation', 'next-resource', binding, async () => {})
        expect(next.disposition).toBe('NEW')
        coordinator.cancel('next-operation')
      } finally {
        wrapper.unmount()
        unregisterInsertDriveDialog()
        dialog.unmount()
        resetCoordinatorForTest()
      }
    },
  )
})
