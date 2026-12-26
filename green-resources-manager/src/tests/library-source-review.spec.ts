import { flushPromises, mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { afterEach, describe, expect, it, vi } from 'vitest'
import BatchImportDialog from '../components/BatchImportDialog.vue'
import { __resetCoordinatorForTest, useBatchImportCoordinator } from '../composables/useBatchImportCoordinator'
import zhCN from '../locales/zh-CN'
import { applyLibrarySession } from '../services/librarySession'
import type { ImportCandidate } from '../types/batch-import'

function selectedVideo(name: string, contentRating: 'unknown' | 'general'): ImportCandidate {
  return {
    name, absolutePath: 'D:/owned-fixture/' + name, relativePath: name, kind: 'file',
    extension: '.mp4', suggestedResourceType: null, classifiedResourceType: 'Video', contentRating,
  }
}

async function prepareScan(candidates: ImportCandidate[], additions: Record<string, unknown> = {}, extraApi: Record<string, unknown> = {}) {
  const save = vi.fn().mockImplementation(async entries => ({ ok: true, count: entries.length }))
  const scan = vi.fn().mockResolvedValue({ success: true, candidates, warnings: [], rootPath: 'D:/owned-fixture', ...additions })
  const binding = vi.fn().mockResolvedValue({ success: true, data: { results: [] } })
  vi.stubGlobal('electronAPI', {
    importScanSelectedSources: scan,
    sqliteGetPageData: vi.fn().mockResolvedValue({ ok: true, data: [] }),
    sqliteBatchAddResourcesToPages: save,
    createStorageBindingsBatch: binding,
    ...extraApi,
  })
  const coordinator = useBatchImportCoordinator()
  await coordinator.openFromGlobal([])
  expect(await coordinator.openSmartImport({ source: 'files', fromGlobalChooser: true })).toBe(true)
  return { coordinator, scan, save, binding }
}

afterEach(() => {
  __resetCoordinatorForTest()
  vi.unstubAllGlobals()
})

describe('library review admission', () => {
  it('rejects attempts to relabel an authoritative pending candidate without a review action', async () => {
    const pending = selectedVideo('PRIVATE_CANARY_7429.mp4', 'unknown')
    const { coordinator, save, binding } = await prepareScan([pending])
    expect(await coordinator.confirm([{ ...pending, contentRating: 'general' }], [])).toBeNull()
    expect(save).not.toHaveBeenCalled()
    expect(binding).not.toHaveBeenCalled()
    expect(coordinator.state.phase).toBe('selecting-candidates')
  })

  it('requires a fresh explicit click after the selected set changes', async () => {
    const pending = selectedVideo('PRIVATE_CANARY_7429.mp4', 'unknown')
    const general = selectedVideo('ordinary.mp4', 'general')
    const { coordinator, save } = await prepareScan([pending, general])
    const wrapper = mount(BatchImportDialog, {
      props: {
        visible: true,
        streamlined: true,
        onConfirm: (candidates: ImportCandidate[], tags: string[], categories: string[]) => {
          void coordinator.confirm(candidates, tags, categories)
        },
      },
      global: { plugins: [createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': zhCN } })] },
    })
    try {
      await flushPromises()
      const pendingRow = wrapper.findAll('.batch-import__file-item').find(row => row.text().includes(pending.name))!
      const generalRow = wrapper.findAll('.batch-import__file-item').find(row => row.text().includes(general.name))!
      expect(pendingRow.text()).toContain('待审核')
      expect(pendingRow.find('video').exists()).toBe(false)
      expect((pendingRow.get('input').element as HTMLInputElement).checked).toBe(false)
      expect((generalRow.get('input').element as HTMLInputElement).checked).toBe(true)
      await pendingRow.get('input').setValue(true)
      expect(wrapper.get('.batch-import__button--confirm').attributes('disabled')).toBeDefined()
      await wrapper.get('[data-action="confirm-general-content"]').trigger('click')
      await generalRow.get('input').setValue(false)
      expect(wrapper.get('.batch-import__button--confirm').attributes('disabled')).toBeDefined()
      expect(save).not.toHaveBeenCalled()
      await wrapper.get('[data-action="confirm-general-content"]').trigger('click')
      await wrapper.get('.batch-import__button--confirm').trigger('click')
      await flushPromises()
      expect(save).toHaveBeenCalledWith([expect.objectContaining({ pageId: 'videos', contentRating: 'general' })])
    } finally {
      wrapper.unmount()
    }
  })
  it('requires a new review after rescanning the same path', async () => {
    const candidate = selectedVideo('PRIVATE_CANARY_7429.mp4', 'unknown')
    const { coordinator, scan, save } = await prepareScan([candidate])
    expect(coordinator.confirmGeneralSourceSelection(coordinator.state.candidates)).toBe(true)
    expect(await coordinator.retrySmartImport()).toBe(true)
    expect(scan).toHaveBeenCalledTimes(2)
    expect(await coordinator.confirm(coordinator.state.candidates, [])).toBeNull()
    expect(save).not.toHaveBeenCalled()
    expect(coordinator.confirmGeneralSourceSelection(coordinator.state.candidates)).toBe(true)
    expect(await coordinator.confirm(coordinator.state.candidates, [])).toMatchObject({ succeeded: 1 })
  })

  it('sends every selected compound constituent as an authorized manifest ID', async () => {
    const video = { ...selectedVideo('ordinary.mp4', 'general'), candidateId: 'video' }
    const still = (id: string, contentRating: 'general' | 'unknown'): ImportCandidate => ({
      ...selectedVideo(id + '.jpg', contentRating), candidateId: id, extension: '.jpg', classifiedResourceType: 'SingleImage',
    })
    const candidates = [still('PRIVATE_CANARY_7429', 'unknown'), still('verified', 'general'), video]
    const commit = vi.fn().mockResolvedValue({ ok: false, code: 'STOP_FIXTURE', message: 'fixture' })
    const { coordinator, save } = await prepareScan(candidates, {
      sourceToken: 'source', mixedPackageManifest: {
        manifestToken: 'manifest', sourceToken: 'source', operationId: 1,
        candidates: candidates.map(candidate => ({ candidateId: candidate.candidateId, candidate })),
        packages: [{
          packageId: 'package', suggestedTitle: 'Package', suggestedCreator: '', relativePath: '.', mediaKinds: ['still', 'video'],
          counts: { still: 2, gif: 0, video: 1 }, members: { still: ['PRIVATE_CANARY_7429', 'verified'], gif: [], video: ['video'] },
          memberDetails: [], albumEligible: true, autoEligible: true, sameKindEligible: false, defaultStaticMode: 'album',
        }],
      },
    }, { mediaGroupCommitSmartPackages: commit })
    expect(await coordinator.confirm(coordinator.state.candidates, [])).toBeNull()
    expect(coordinator.confirmGeneralSourceSelection(coordinator.state.candidates)).toBe(true)
    await coordinator.confirm(coordinator.state.candidates, [])
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({
      manifestToken: 'manifest',
      selectedCandidateIds: expect.arrayContaining(['PRIVATE_CANARY_7429', 'verified', 'video']),
      confirmedGeneralCandidateIds: expect.arrayContaining(['PRIVATE_CANARY_7429', 'verified', 'video']),
      packages: [expect.objectContaining({ packageId: 'package', staticMode: 'album' })],
    }))
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps a general-only scan on its ordinary entry without explicit confirmation', async () => {
    const { coordinator, save } = await prepareScan([selectedVideo('ordinary.mp4', 'general')])
    expect(await coordinator.confirm(coordinator.state.candidates, [])).toMatchObject({ succeeded: 1 })
    expect(save.mock.calls[0][0][0]).not.toHaveProperty('contentRating')
  })

  it('drops stale candidates and waits for an already running commit without publishing its old result', async () => {
    applyLibrarySession({ libraryId: 'ingress-fixture', generation: 1 })
    const pending = selectedVideo('PRIVATE_CANARY_7429.mp4', 'unknown')
    const { coordinator: staleCoordinator, save: staleSave } = await prepareScan([pending])
    expect(staleCoordinator.confirmGeneralSourceSelection(staleCoordinator.state.candidates)).toBe(true)
    applyLibrarySession({ libraryId: 'ingress-fixture', generation: 2 })
    expect(staleCoordinator.state.phase).toBe('idle')
    expect(staleCoordinator.state.candidates).toEqual([])
    expect(await staleCoordinator.confirm([pending], [])).toBeNull()
    expect(staleSave).not.toHaveBeenCalled()

    let entered!: () => void
    let finish!: (value: unknown) => void
    const saveEntered = new Promise<void>(resolve => { entered = resolve })
    const saveResult = new Promise<unknown>(resolve => { finish = resolve })
    const persist = vi.fn(() => { entered(); return saveResult })
    const { coordinator } = await prepareScan([selectedVideo('ordinary.mp4', 'general')], {}, {
      sqliteBatchAddResourcesToPages: persist,
    })
    const notify = { toast: vi.fn() }
    coordinator.setGlobalNotify(notify)
    const commit = coordinator.confirm(coordinator.state.candidates, [])
    await saveEntered
    applyLibrarySession({ libraryId: 'ingress-fixture', generation: 3 })
    expect(coordinator.state.phase).toBe('importing')
    expect(coordinator.state.loading).toBe(true)
    finish({ ok: true, count: 1 })
    expect(await commit).toBeNull()
    expect(coordinator.state.phase).toBe('idle')
    expect(coordinator.state.summary).toBeNull()
    expect(notify.toast).not.toHaveBeenCalled()
    expect(persist).toHaveBeenCalledOnce()
  })

})
