import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import BatchImportDialog from '../components/BatchImportDialog.vue'
import GlobalBatchImportHost from '../components/app-shell/GlobalBatchImportHost.vue'
import { emitRendererEvent } from '../services/rendererEventBus'
import { RESOURCE_TYPES } from '../types/page'
import zhCN from '../locales/zh-CN'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { __resetCoordinatorForTest, useBatchImportCoordinator } from '../composables/useBatchImportCoordinator'
import type { ImportCandidate } from '../types/batch-import'

function video(name: string): ImportCandidate {
  return {
    name, absolutePath: 'D:/selected/' + name, relativePath: name, kind: 'file',
    extension: '.mp4', suggestedResourceType: null, classifiedResourceType: 'Video',
  }
}

afterEach(() => {
  __resetCoordinatorForTest()
  vi.unstubAllGlobals()
})

describe('streamlined batch import source lifecycle', () => {
  it('offers all system categories, restores preferred mode, and hides directory history during disguise', async () => {
    const ids = ['games', 'software', 'images', 'single-image', 'videos', 'anime-series', 'novels', 'websites', 'audio', 'other']
    const pages = RESOURCE_TYPES.map((type, order) => ({ id: ids[order], type, name: type, icon: 'file', order }))
    const setPreferred = vi.fn().mockResolvedValue(true)
    const scan = vi.fn().mockResolvedValue({ success: false, code: 'CANCELLED', message: '' })
    vi.stubGlobal('electronAPI', {
      importGetPreferredMode: vi.fn().mockResolvedValue('novels'),
      importSetPreferredMode: setPreferred,
      importListRecentSources: vi.fn().mockResolvedValue([{ id: 'folder-1', label: 'Owned fixture folder' }]),
      importScanSelectedSources: scan,
    })
    const wrapper = mount(GlobalBatchImportHost, {
      attachTo: document.body,
      props: { streamlined: true, pages, registryCategories: [], navigateTo: vi.fn() },
      global: { plugins: [createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } })] },
    })
    try {
      wrapper.vm.openBatchImport()
      await flushPromises()
      const [smartMode, fixedMode] = wrapper.findAll('.global-batch-import__modes button')
      expect(fixedMode.attributes('aria-pressed')).toBe('true')
      await fixedMode.trigger('keydown', { key: 'ArrowLeft' })
      expect(smartMode.attributes('aria-pressed')).toBe('true')
      expect(document.activeElement).toBe(smartMode.element)
      expect(wrapper.find('[role="combobox"]').exists()).toBe(false)
      await smartMode.trigger('keydown', { key: 'ArrowRight' })
      expect(fixedMode.attributes('aria-pressed')).toBe('true')
      const fixedCategory = wrapper.get('[role="combobox"]')
      expect(fixedCategory.text()).toContain('Novel')
      const label = wrapper.get('.global-batch-import__mode label').element as HTMLLabelElement
      expect(label.control).toBe(fixedCategory.element)
      ;(fixedCategory.element as HTMLButtonElement).focus()
      await fixedCategory.trigger('click')
      const listId = fixedCategory.attributes('aria-controls')
      const list = document.getElementById(listId)
      expect(list?.parentElement).toBe(document.body)
      expect(wrapper.get('[role="dialog"]').attributes('aria-owns')).toBe(listId)
      expect(Array.from(list?.querySelectorAll('[role="option"]') ?? [], option => option.textContent?.trim())).toEqual(RESOURCE_TYPES)
      expect(list?.querySelector('[aria-selected="true"]')?.textContent?.trim()).toBe('Novel')
      await fixedCategory.trigger('keydown', { key: 'Escape' })
      expect(fixedCategory.attributes('aria-expanded')).toBe('false')
      expect(document.activeElement).toBe(fixedCategory.element)
      expect(useBatchImportCoordinator().state.phase).toBe('selecting-target')
      expect(wrapper.text()).toContain('Owned fixture folder')
      emitRendererEvent('disguise-mode-changed', { enabled: true })
      await flushPromises()
      expect(wrapper.text()).not.toContain('Owned fixture folder')
      await fixedCategory.trigger('click')
      const reopened = document.getElementById(fixedCategory.attributes('aria-controls'))
      const videoOption = Array.from(reopened?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
        .find(option => option.textContent?.trim() === 'Video')
      expect(videoOption).toBeDefined()
      videoOption?.click()
      await flushPromises()
      expect(fixedCategory.text()).toContain('Video')
      expect(setPreferred).toHaveBeenCalledWith('videos')
      await wrapper.get('.global-batch-import__choose-files').trigger('click')
      expect(scan).toHaveBeenCalledWith(expect.objectContaining({ mode: 'page', pageId: 'videos', resourceType: 'Video', source: 'files' }))
      await flushPromises()
      expect(useBatchImportCoordinator().state.phase).toBe('selecting-target')

      let finishScan!: (result: unknown) => void
      scan.mockImplementationOnce(() => new Promise(resolve => { finishScan = resolve }))
      await wrapper.get('.global-batch-import__choose-files').trigger('click')
      expect(useBatchImportCoordinator().state.phase).toBe('scanning')
      wrapper.getComponent(BatchImportDialog).vm.$emit('close')
      await flushPromises()
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
      finishScan({ success: false, code: 'CANCELLED', message: '' })
      await flushPromises()
      expect(useBatchImportCoordinator().state.phase).toBe('idle')
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('reauthorizes a recent source, excludes duplicates, and records only saved identities', async () => {
    const existing = video('existing.mp4')
    const added = video('added.mp4')
    const scan = vi.fn().mockResolvedValue({
      success: true, candidates: [existing, added], rootPath: 'D:/selected', warnings: [], scanProof: 'proof',
    })
    const save = vi.fn().mockResolvedValue({ ok: true, count: 1 })
    const record = vi.fn().mockResolvedValue(true)
    const discard = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('electronAPI', {
      importScanSelectedSources: scan,
      sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [{ resourcePath: { value: existing.absolutePath } }] }),
      sqliteBatchAddResourcesToPages: save,
      createStorageBindingsBatch: vi.fn().mockResolvedValue({ success: true, data: { results: [{ success: false }] } }),
      createStorageBinding: vi.fn(),
      importRecordRecentSources: record,
      importDiscardRecentSourceProof: discard,
    })

    const coordinator = useBatchImportCoordinator()
    await coordinator.openFromGlobal([])
    const operationId = coordinator.state.operationId
    expect(await coordinator.openSmartImport({ source: 'recent', recentRootId: 'root-id', fromGlobalChooser: true })).toBe(true)
    expect(scan).toHaveBeenCalledWith({ source: 'recent', recentRootId: 'root-id', operationId, mode: 'auto' })
    expect(coordinator.state.candidates.map(item => item.duplicateInDB)).toEqual([true, false])
    expect(await coordinator.confirm([existing], [])).toBeNull()
    expect(save).not.toHaveBeenCalled()
    const summary = await coordinator.confirm([existing, added], ['creator:Name'])
    expect(save).toHaveBeenCalledOnce()
    expect(summary).toMatchObject({ succeeded: 1, duplicate: 1, total: 2 })
    expect(summary?.items).toContainEqual({ status: 'duplicate', reason: 'duplicateInDB', absolutePath: existing.absolutePath })
    const committed = summary?.items[0]
    expect(committed).toMatchObject({ status: 'success', pageId: 'videos', resourceType: 'movie', absolutePath: added.absolutePath })
    expect(record).toHaveBeenCalledWith('proof', [{ resourceType: 'movie', resourceId: committed?.resourceId }])
    expect(coordinator.state.resultCreatorNames).toEqual(['Name'])
    coordinator.close()
    expect(discard).toHaveBeenCalledWith('proof')
  })

  it('counts stills already covered by a saved album while keeping other incremental candidates', async () => {
    const still = (id: string, path: string): ImportCandidate => ({
      ...video(path), candidateId: id, extension: '.jpg', classifiedResourceType: 'SingleImage',
    })
    const stills = [
      still('still1', 'Work/001.jpg'), still('still2', 'Work/002.jpg'),
      still('new-still', 'Work/003.jpg'), still('unrelated', 'Other/001.jpg'),
    ]
    const clip = { ...video('Work/video.mp4'), candidateId: 'clip' }
    const candidates = [...stills, clip]
    const derivedFolder: ImportCandidate = {
      ...video('Work'), kind: 'folder', extension: '', classifiedResourceType: 'Anime',
    }
    let clipAlreadySaved = false
    const sqliteGetPageData = vi.fn(async (pageId: string) => ({
      ok: true, data: pageId === 'images' ? [{ resourcePath: 'd:/selected/work/' }]
        : pageId === 'videos' && clipAlreadySaved ? [{ resourcePath: clip.absolutePath }] : [],
    }))
    vi.stubGlobal('electronAPI', {
      sqliteGetPageData,
      mediaGroupCommitSmartPackages: vi.fn(),
      importScanSelectedSources: vi.fn().mockResolvedValue({
        success: true, candidates: [...stills, derivedFolder], rootPath: 'D:/selected', warnings: [],
        mixedPackageManifest: {
          operationId: 1, manifestToken: 'manifest', sourceToken: 'source',
          candidates: candidates.map(candidate => ({ candidateId: candidate.candidateId, candidate })),
          packages: [{
            packageId: 'work', relativePath: 'Work', suggestedTitle: 'Work', suggestedCreator: '',
            mediaKinds: ['still', 'video'], counts: { still: 3, gif: 0, video: 1 }, memberDetails: [],
            members: { still: ['still1', 'still2', 'new-still'], gif: [], video: ['clip'] },
            albumEligible: true, autoEligible: true, sameKindEligible: false,
            defaultStaticMode: 'album', albumCandidateId: 'album',
          }],
        },
      }),
    })
    const coordinator = useBatchImportCoordinator()
    expect(await coordinator.openSmartImport({ source: 'recent', recentRootId: 'album-root' })).toBe(true)
    expect(sqliteGetPageData).toHaveBeenCalledWith('images')
    const scanned = new Map(coordinator.state.candidates.map(item => [item.candidateId, item.duplicateInDB]))
    expect(scanned.get('still1')).toBe(true)
    expect(scanned.get('still2')).toBe(true)
    expect(scanned.get('new-still')).toBe(true)
    expect(scanned.get('unrelated')).toBe(false)
    expect(scanned.get('clip')).toBe(false)
    expect(await coordinator.confirm(stills.slice(0, 3), [])).toBeNull()
    coordinator.close()

    clipAlreadySaved = true
    expect(await coordinator.openSmartImport({ source: 'recent', recentRootId: 'album-root' })).toBe(true)
    expect(coordinator.state.mixedPackagePlans[0].enabled).toBe(false)
    expect(coordinator.state.candidates).not.toContainEqual(expect.objectContaining({ absolutePath: derivedFolder.absolutePath }))
    expect(coordinator.state.candidates).toContainEqual(expect.objectContaining({ candidateId: 'clip', duplicateInDB: true }))
    coordinator.setMixedPackagingEnabled(false)
    expect(coordinator.state.candidates).not.toContainEqual(expect.objectContaining({ absolutePath: derivedFolder.absolutePath }))
    expect(coordinator.state.candidates).toContainEqual(expect.objectContaining({ candidateId: 'clip', duplicateInDB: true }))
  })

  it('cancels native scanning and discards a delayed authorization proof', async () => {
    let finish!: (value: unknown) => void
    let progress!: (value: { operationId: number; discovered: number }) => void
    const unsubscribe = vi.fn()
    const cancel = vi.fn().mockResolvedValue(true)
    const discard = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('electronAPI', {
      importScanSelectedSources: () => new Promise(resolve => { finish = resolve }),
      onImportScanProgress: (listener: typeof progress) => {
        progress = listener
        return unsubscribe
      },
      importCancelSelectedScan: cancel,
      importDiscardRecentSourceProof: discard,
    })
    const coordinator = useBatchImportCoordinator()
    const pending = coordinator.openSmartImport({ source: 'folder' })
    const operationId = coordinator.state.operationId
    progress({ operationId: operationId + 1, discovered: 200 })
    expect(coordinator.state.scanDiscovered).toBe(0)
    progress({ operationId, discovered: 8 })
    expect(coordinator.state.scanDiscovered).toBe(8)
    coordinator.close()
    expect(cancel).toHaveBeenCalledWith(operationId)
    finish({ success: true, candidates: [], rootPath: '', warnings: [], scanProof: 'late-proof' })
    expect(await pending).toBe(false)
    expect(discard).toHaveBeenCalledWith('late-proof')
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(coordinator.state.phase).toBe('idle')
  })
})
