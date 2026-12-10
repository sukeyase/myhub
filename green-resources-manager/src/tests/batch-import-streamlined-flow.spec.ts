import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import BatchImportDialog from '../components/BatchImportDialog.vue'
import GlobalBatchImportHost from '../components/app-shell/GlobalBatchImportHost.vue'
import { __resetCoordinatorForTest, useBatchImportCoordinator } from '../composables/useBatchImportCoordinator'
import type { ImportCandidate } from '../types/batch-import'
import en from '../locales/en'

function candidate(filename: string, duplicateInDB = false): ImportCandidate {
  return {
    absolutePath: `C:\\isolated-import-fixture\\${filename}`,
    relativePath: filename,
    name: filename,
    kind: 'file',
    extension: '.txt',
    suggestedResourceType: 'novel',
    duplicateInDB,
  }
}

describe('streamlined batch import workbench', () => {
  let dialog: VueWrapper | undefined

  function open(extra: { scanDiscovered?: number; resultCreatorNames?: string[] } = {}) {
    const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })
    dialog = mount(BatchImportDialog, { global: { plugins: [i18n] }, props: { visible: true, streamlined: true, ...extra } })
    return dialog
  }

  beforeEach(() => {
    __resetCoordinatorForTest()
    vi.stubGlobal('electronAPI', undefined)
  })

  afterEach(() => {
    dialog?.unmount()
    dialog = undefined
    __resetCoordinatorForTest()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shows discovered items during scanning and offers cancellation while loading', async () => {
    Object.assign(useBatchImportCoordinator().state, {
      phase: 'scanning',
      visible: true,
      loading: true,
      scanCountsByType: { Novel: 8 },
    })
    const wrapper = open({ scanDiscovered: 8 })
    expect(wrapper.get('[role="status"]').text()).toContain('8 candidates found')
    expect(wrapper.get('.batch-import-scan__type-counts').text()).toContain('Novels 8')
    const cancel = wrapper.get('.batch-import__button--cancel')
    expect(cancel.attributes('disabled')).toBeUndefined()
    await cancel.trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it('reviews candidates, grouping and metadata together and confirms the selected new items once', async () => {
    const fresh = { ...candidate('[Artist] fresh.txt'), relativePath: 'Hero - Works/[Artist] fresh.txt' }
    const duplicate = candidate('duplicate.txt', true)
    const unsupported = { ...candidate('unknown.bin'), extension: '.bin', suggestedResourceType: null }
    Object.assign(useBatchImportCoordinator().state, {
      phase: 'selecting-candidates',
      visible: true,
      incremental: true,
      targetPageId: 'novels',
      availablePages: [{ id: 'novels', name: 'Novels', resourceTypes: ['novel'] }],
      candidates: [fresh, duplicate, unsupported],
    })
    const wrapper = open()
    expect(wrapper.findAll('.batch-import__workbench-grid--streamlined > .batch-import__workbench-panel')).toHaveLength(3)
    expect(wrapper.findAll('.batch-import__file-item')).toHaveLength(1)
    await wrapper.get('.batch-import__workbench-panel--candidates .batch-import__group-label input').setValue(false)
    const [freshCheckbox, duplicateCheckbox, unsupportedCheckbox] = wrapper.findAll('.batch-import__file-item input[type="checkbox"]')
    expect((freshCheckbox.element as HTMLInputElement).checked).toBe(true)
    expect((duplicateCheckbox.element as HTMLInputElement).checked).toBe(false)
    expect((duplicateCheckbox.element as HTMLInputElement).disabled).toBe(true)
    expect((unsupportedCheckbox.element as HTMLInputElement).checked).toBe(false)
    expect((unsupportedCheckbox.element as HTMLInputElement).disabled).toBe(true)
    expect(wrapper.get('.batch-import__workbench-conflict-counts').text()).toContain('Duplicate1')

    const suggestionButtons = wrapper.findAll('.batch-import-metadata__suggestions button')
    expect(suggestionButtons.map(button => button.text())).toEqual(['Artist', 'Hero', 'Hero - Works'])
    await suggestionButtons[0].trigger('click')
    await suggestionButtons[1].trigger('click')
    const tagInput = wrapper.get('.batch-import__tag-input')
    await tagInput.setValue('fixture tag')
    await tagInput.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('confirm')).toBeUndefined()
    const commit = wrapper.get('.batch-import__button--confirm')
    expect(commit.text()).toBe('Import 1 item')
    await commit.trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([[[fresh], ['creator:Artist', 'character:Hero', 'fixture tag'], []]])
  })

  it('offers result actions without automatically navigating', async () => {
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
    Object.assign(useBatchImportCoordinator().state, {
      phase: 'summary',
      visible: true,
      summary: { total: 1, succeeded: 1, duplicate: 0, skipped: 0, failed: 0, items: [
        { absolutePath: candidate('fresh.txt').absolutePath, status: 'success', resourceId: 'f1', pageId: 'novels', resourceType: 'novel' },
      ] },
    })
    const wrapper = open({ resultCreatorNames: ['Fixture Artist'] })
    expect(wrapper.text()).toContain('Import Complete')
    expect(wrapper.emitted('view-import-result')).toBeUndefined()
    await wrapper.get('.batch-import__button--confirm').trigger('click')
    expect(wrapper.emitted('view-import-result')).toHaveLength(1)
    await wrapper.findAll('button').find(button => button.text() === 'Continue importing')?.trigger('click')
    expect(wrapper.emitted('continue-import')).toHaveLength(1)
    await wrapper.findAll('button').find(button => button.text() === 'Copy summary')?.trigger('click')
    expect(writeText).toHaveBeenCalledOnce()
    expect(writeText.mock.calls[0][0]).not.toContain('isolated-import-fixture')
    await wrapper.get('.batch-import__result-creator-actions button').trigger('click')
    expect(wrapper.emitted('link-result-creator')).toEqual([['Fixture Artist']])
  })

  it('lists a recent folder by its label and opens it with its opaque ID', async () => {
    const scan = vi.fn(async () => ({ success: false, code: 'UNREADABLE', message: 'Cannot read folder' }))
    vi.stubGlobal('electronAPI', {
      importListRecentSources: vi.fn(async () => [{ id: 'recent-fixture-id', label: 'Fixture folder' }]),
      importScanSelectedSources: scan,
    })
    const i18n = createI18n({ legacy: false, locale: 'en', messages: { en } })
    const wrapper = mount(GlobalBatchImportHost, {
      global: { plugins: [i18n] },
      props: {
        pages: [{ id: 'novels', name: 'Novels', icon: 'novel', type: 'Novel', order: 1 }],
        navigateTo: vi.fn(),
        registryCategories: null,
        streamlined: true,
      },
    })
    dialog = wrapper
    wrapper.vm.openBatchImport()
    await flushPromises()
    const [smartMode, fixedMode] = wrapper.findAll('.global-batch-import__modes button')
    expect(smartMode.attributes('aria-pressed')).toBe('true')
    expect(wrapper.find('.global-batch-import__mode select').exists()).toBe(false)
    await fixedMode.trigger('click')
    expect(wrapper.find('.global-batch-import__mode select').exists()).toBe(true)
    await smartMode.trigger('click')
    expect(wrapper.find('.global-batch-import__mode select').exists()).toBe(false)
    const recent = wrapper.get('.global-batch-import__recent button')
    expect(recent.text()).toBe('Fixture folder')
    expect(wrapper.text()).not.toContain('recent-fixture-id')
    await recent.trigger('click')
    await flushPromises()
    expect(scan).toHaveBeenCalledExactlyOnceWith({
      source: 'recent',
      mode: 'auto',
      operationId: expect.any(Number),
      recentRootId: 'recent-fixture-id',
    })
    expect(wrapper.get('[role="alert"]').text()).toContain('Cannot read folder')
  })
})
