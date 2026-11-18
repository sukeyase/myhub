import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import FolderPickerDialog from '../components/FolderPickerDialog.vue'
import ResourceFolderEditDialog from '../components/ResourceFolderEditDialog.vue'
import coverManager from '../utils/CoverManager'
import en from '../locales/en/common.json'
import zhCN from '../locales/zh-CN/common.json'
import zhTW from '../locales/zh-TW/common.json'
import ja from '../locales/ja/common.json'

vi.mock('../utils/CoverManager', () => ({ default: {
  getFolderCoverUrl: vi.fn(async () => null),
  discardStaging: vi.fn(async () => {}),
  invalidateCoverOperations: vi.fn(),
} }))

const wrappers: VueWrapper[] = []
const hosts: HTMLElement[] = []
class Resource {}
function render(component: any, props = {}, locale = 'en') {
  const host = document.createElement('div')
  host.className = 'stacking-parent'
  host.style.transform = 'translateX(0)'
  document.body.appendChild(host)
  hosts.push(host)
  const wrapper = mount(component, {
    attachTo: host,
    props: { visible: true, ...(component === ResourceFolderEditDialog ? { resourceClass: Resource } : {}), ...props },
    global: {
      plugins: [createI18n({ legacy: false, locale, messages: {
        en: { common: en }, 'zh-CN': { common: zhCN }, 'zh-TW': { common: zhTW }, ja: { common: ja },
      } })],
      stubs: { ResourceMetadataForm: true, TagSelectionPanel: true, FolderCoverPicker: true, SyncTagsDialog: true },
    },
  })
  wrappers.push(wrapper)
  return { wrapper, host }
}
function button(selector: string) { return document.body.querySelector<HTMLButtonElement>(selector)! }
function cleanup() {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  hosts.splice(0).forEach(host => host.remove())
  vi.clearAllMocks()
}
afterEach(cleanup)

describe('folder modal body presentation', () => {
  it('cleanup preserves unrelated body content', () => {
    const sentinel = document.createElement('aside')
    document.body.appendChild(sentinel)
    try {
      render(FolderPickerDialog)
      cleanup()
      expect(sentinel.parentElement).toBe(document.body)
      expect(document.body.querySelector('.stacking-parent')).toBeNull()
      expect(document.body.querySelector('.modal-overlay')).toBeNull()
    } finally {
      sentinel.remove()
    }
  })

  for (const component of [FolderPickerDialog, ResourceFolderEditDialog]) {
    it(`${component.name} escapes the parent stack and removes its overlay on hide and unmount`, async () => {
      const { wrapper, host } = render(component)
      expect(host.querySelector('.modal-overlay')).toBeNull()
      expect(document.body.querySelector('.modal-overlay')?.parentElement).toBe(document.body)
      await wrapper.setProps({ visible: false })
      expect(document.body.querySelector('.modal-overlay')).toBeNull()
      await wrapper.setProps({ visible: true })
      expect(document.body.querySelectorAll('.modal-overlay')).toHaveLength(1)
      wrapper.unmount()
      wrappers.splice(wrappers.indexOf(wrapper), 1)
      expect(document.body.querySelector('.modal-overlay')).toBeNull()
    })
  }

  for (const [locale, messages] of Object.entries({ en, 'zh-CN': zhCN, 'zh-TW': zhTW, ja })) {
    it(`uses existing common button translations in ${locale}`, async () => {
      const { wrapper: picker } = render(FolderPickerDialog, {}, locale)
      expect(button('.btn-cancel').textContent).toBe(messages.cancel)
      expect(button('.btn-confirm').textContent).toBe(messages.confirm)
      picker.unmount()
      wrappers.splice(wrappers.indexOf(picker), 1)
      const { wrapper: editor } = render(ResourceFolderEditDialog, {}, locale)
      expect(button('.btn-cancel').textContent).toBe(messages.cancel)
      expect(button('.btn-confirm').textContent).toBe(messages.confirm)
      await editor.setProps({ mode: 'edit' })
      expect(button('.btn-confirm').textContent).toBe(messages.save)
    })
  }

  it('keeps a busy picker target open and blocks confirm/create/cancel until its write settles', async () => {
    const { wrapper } = render(FolderPickerDialog, { busy: true })
    await wrapper.setData({ selectedFolderId: 'leaf', loading: false })
    const vm = wrapper.vm as any
    vm.handleConfirm()
    vm.handleCreateNew()
    vm.handleClose()
    document.body.querySelector('.modal-overlay')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(button('.btn-confirm').disabled).toBe(true)
    expect(button('.btn-cancel').disabled).toBe(true)
    expect(wrapper.emitted('select')).toBeUndefined()
    expect(wrapper.emitted('create-new')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
    await wrapper.setProps({ busy: false })
    vm.handleConfirm()
    expect(wrapper.emitted('select')).toEqual([['leaf']])
  })

  it('blocks repeated save and every close path while busy, preserving cancel staging cleanup afterward', async () => {
    const { wrapper } = render(ResourceFolderEditDialog, { busy: true, mode: 'edit', folderData: { id: 'folder-1', name: 'Folder' } })
    await wrapper.setData({ folderFormData: { name: 'Folder' }, coverStagingToken: 'staged' })
    for (const selector of ['.btn-confirm', '.btn-cancel', '.btn-close']) {
      expect(button(selector).disabled).toBe(true)
      button(selector).click()
    }
    const vm = wrapper.vm as any
    vm.handleConfirm()
    vm.handleClose()
    document.body.querySelector('.modal-overlay')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(wrapper.emitted('confirm')).toBeUndefined()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(coverManager.discardStaging).not.toHaveBeenCalled()
    expect(coverManager.invalidateCoverOperations).not.toHaveBeenCalled()
    expect(vm.coverStagingToken).toBe('staged')

    await wrapper.setProps({ busy: false })
    expect(button('.btn-confirm').disabled).toBe(false)
    button('.btn-confirm').click()
    expect(wrapper.emitted('confirm')).toHaveLength(1)
    button('.btn-cancel').click()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(coverManager.discardStaging).toHaveBeenCalledWith('folder-1')
    expect(coverManager.invalidateCoverOperations).toHaveBeenCalledWith('folder-1')
    expect(vm.coverStagingToken).toBe('')
  })
})
