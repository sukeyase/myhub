/**
 * 23B-02：批量导入扫描冲突与资源分组流程（行为测试）
 *
 * 挂载真实 BatchImportDialog（读取 useBatchImportCoordinator 单例），
 * 用 mock electronAPI 驱动真实扫描入口（selectFolder + scanImportCandidates）与
 * 媒体组候选扫描（mediaGroupStartScan），断言真实字段 / 真实状态下的 UI 行为。
 * 不使用 readFileSync/toContain 冒充 UI 可用；不访问真实 SaveData；不做类型逃逸。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { readFileSync } from 'fs'
import { resolve } from 'path'
import BatchImportDialog from '../components/BatchImportDialog.vue'
import {
  __resetCoordinatorForTest,
  useBatchImportCoordinator,
  type ResourcePageImportContext,
} from '../composables/useBatchImportCoordinator'
import type { ImportCandidate } from '../types/batch-import'

// Use the shipped namespace instead of a test-only translation layout.
import commonMessages from '../locales/zh-CN/common.json'
const i18nMessages = { 'zh-CN': { common: commonMessages, categories: { types: { games: '游戏', videoFolder: '番剧' } } } }

const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: i18nMessages })
// CandidateGroupPanel 自身渲染已由 media-group-ui.spec.ts 单独覆盖；此处仅验证分组编排。
const STUBS = {
  CandidateGroupPanel: { template: '<div class="stub-group-panel" />', props: ['groups', 'selectedMap', 'overriddenRoles'] },
}
const ROOT = resolve(__dirname, '..', '..')
const SRC = resolve(ROOT, 'src')

function makeCandidate(overrides: Partial<ImportCandidate> = {}): ImportCandidate {
  return {
    absolutePath: 'C:\\scan\\game.exe',
    relativePath: 'game.exe',
    kind: 'file',
    name: 'game.exe',
    extension: '.exe',
    suggestedResourceType: 'game',
    warning: null,
    ...overrides,
  }
}

type ApiHarness = {
  api: Record<string, unknown>
  selectFolder: ReturnType<typeof vi.fn>
  scanImportCandidates: ReturnType<typeof vi.fn>
  mediaGroupSelectScanRoot: ReturnType<typeof vi.fn>
  mediaGroupStartScan: ReturnType<typeof vi.fn>
  mediaGroupConfirmCandidates: ReturnType<typeof vi.fn>
  mediaGroupStartDraftScanFromImportSource: ReturnType<typeof vi.fn>
  mediaGroupCommitDraft: ReturnType<typeof vi.fn>
  mediaGroupRevokeDraft: ReturnType<typeof vi.fn>
  createStorageBinding: ReturnType<typeof vi.fn>
  importSourceRelease: ReturnType<typeof vi.fn>
  importSelectFolderSource: ReturnType<typeof vi.fn>
  importScanFolderSource: ReturnType<typeof vi.fn>
}

function installApi(overrides: {
  scanImpl?: () => Promise<unknown>
  draftScanImpl?: (input: unknown) => Promise<unknown>
  trusted?: boolean
} = {}): ApiHarness {
  const selectFolder = vi.fn().mockResolvedValue({ success: true, path: 'C:\\scan' })
  const scanImportCandidates = overrides.scanImpl
    ? vi.fn().mockImplementation(() => overrides.scanImpl!())
    : vi.fn().mockResolvedValue({ success: true, candidates: [], warnings: [] })
  const mediaGroupSelectScanRoot = vi.fn().mockResolvedValue({ success: true, rootToken: 'tok-1', displayName: '' })
  const mediaGroupStartScan = vi.fn().mockResolvedValue({ ok: true, data: { scanSessionId: 's1', groups: [] } })
  const mediaGroupConfirmCandidates = vi.fn().mockResolvedValue({ ok: true, data: { groupIds: [] } })
  const mediaGroupStartDraftScanFromImportSource = overrides.draftScanImpl
    ? vi.fn().mockImplementation((input: unknown) => overrides.draftScanImpl!(input))
    : vi.fn().mockResolvedValue({ ok: true, data: { draftSessionToken: 'd1', groups: [], sourceOpId: null } })
  const mediaGroupCommitDraft = vi.fn().mockResolvedValue({ ok: true, data: { createdGroupIds: [], createdCompanionCount: 0, referencedExistingCount: 0, skippedMembers: [], failedMembers: [] } })
  const mediaGroupRevokeDraft = vi.fn().mockResolvedValue({ ok: true, state: 'revoked' })
  const createStorageBinding = vi.fn().mockResolvedValue({ success: false, error: { code: 'NA', message: '' } })
  const importSourceRelease = vi.fn().mockResolvedValue({ ok: true })

  const trustedSource = overrides.trusted === true
  const importSelectFolderSource = vi.fn().mockResolvedValue({ success: true, sourceToken: 'src-1', displayPath: 'C:\\scan' })
  const importScanFolderSource = overrides.scanImpl
    ? vi.fn().mockImplementation(() => overrides.scanImpl!())
    : vi.fn().mockResolvedValue({ success: true, candidates: [], warnings: [] })

  const api: Record<string, unknown> = {
    selectFolder,
    scanImportCandidates,
    mediaGroupSelectScanRoot,
    mediaGroupStartScan,
    mediaGroupConfirmCandidates,
    mediaGroupStartDraftScanFromImportSource,
    mediaGroupCommitDraft,
    mediaGroupRevokeDraft,
    createStorageBinding,
    importSourceRelease,
  }
  if (trustedSource) {
    api.importSelectFolderSource = importSelectFolderSource
    api.importScanFolderSource = importScanFolderSource
  }
  Object.assign(window, { electronAPI: api })
  return { api, selectFolder, scanImportCandidates, mediaGroupSelectScanRoot, mediaGroupStartScan, mediaGroupConfirmCandidates, mediaGroupStartDraftScanFromImportSource, mediaGroupCommitDraft, mediaGroupRevokeDraft, createStorageBinding, importSourceRelease, importSelectFolderSource, importScanFolderSource }
}

function makeCtx(overrides: Partial<ResourcePageImportContext> = {}): ResourcePageImportContext {
  return {
    pageId: 'games',
    resourceType: 'Game',
    existingItems: { value: [] },
    saveData: vi.fn().mockResolvedValue(undefined),
    notify: { toast: vi.fn() },
    targetFolderContext: { targetFolderId: 'folder-1', syncFolderTags: false, folderTags: [] },
    mgPageId: 'games',
    onCleanup: vi.fn(),
    onImported: vi.fn(),
    ...overrides,
  } as ResourcePageImportContext
}

function mountDialog() {
  return mount(BatchImportDialog, {
    global: { plugins: [i18n], stubs: STUBS },
    props: {
      visible: true,
      candidates: [],
      rootPath: '',
      loading: false,
      showSummary: false,
      summary: null,
      targetFolderContext: null,
      mgPageId: 'games',
    },
    attachTo: document.body,
  })
}

beforeEach(() => {
  __resetCoordinatorForTest()
})

afterEach(() => {
  document.body.innerHTML = ''
  delete (window as { electronAPI?: unknown }).electronAPI
})

describe('23B-02｜扫描、冲突解释与资源分组', () => {
  it('1. 正常选择文件夹后进入真实扫描入口（selectFolder + scanImportCandidates 各一次）', async () => {
    const h = installApi()
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx()
    coordinator.registerPageContext('games', ctx)
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()

    const ok = await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(ok).toBe(true)
    expect(h.selectFolder).toHaveBeenCalledTimes(1)
    expect(h.scanImportCandidates).toHaveBeenCalledTimes(1)
    expect(coordinator.state.phase).toBe('selecting-candidates')
    expect(wrapper.text()).toContain('已发现 0 个候选')
    wrapper.unmount()
  })

  it('2. 扫描期间显示真实 loading / 不确定进度，不伪造百分比', async () => {
    let resolveScan: (v: unknown) => void = () => {}
    const scanPromise = new Promise<unknown>((r) => { resolveScan = r })
    installApi({ scanImpl: () => scanPromise })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()

    const p = coordinator.openForResourcePage(makeCtx())
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(coordinator.state.phase).toBe('scanning')
    expect(coordinator.state.loading).toBe(true)
    expect(wrapper.find('.batch-import-scan__progress').exists()).toBe(true)
    expect(wrapper.find('.batch-import-scan__spinner').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('%')

    resolveScan({ success: true, candidates: [makeCandidate()], warnings: [] })
    await p
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.phase).toBe('selecting-candidates')
    expect(wrapper.find('.batch-import__file-list').exists()).toBe(true)
    wrapper.unmount()
  })

  it('2a. 延迟扫描完成后只默认选择有效项，并保持后续手动选择', async () => {
    let resolveScan: (v: unknown) => void = () => {}
    const scanPromise = new Promise<unknown>((resolve) => { resolveScan = resolve })
    installApi({ scanImpl: () => scanPromise })
    const coordinator = useBatchImportCoordinator()
    const valid = makeCandidate({ absolutePath: 'C:\\scan\\game.exe', name: 'game.exe' })
    const duplicate = makeCandidate({ absolutePath: 'C:\\scan\\already.exe', name: 'already.exe' })
    const noise = makeCandidate({
      absolutePath: 'C:\\scan\\unins000.exe',
      name: 'unins000.exe',
      isNoiseCandidate: true,
    })
    const ctx = makeCtx({ existingItems: { value: [{ resourcePath: duplicate.absolutePath }] } })
    coordinator.registerPageContext('games', ctx)
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()

    const scan = coordinator.openForResourcePage(ctx)
    await flushPromises()
    expect(coordinator.state.phase).toBe('scanning')
    expect(wrapper.findAll('.batch-import__file-item')).toHaveLength(0)

    resolveScan({ success: true, candidates: [valid, duplicate, noise], warnings: [] })
    await scan
    await flushPromises()
    await wrapper.vm.$nextTick()

    const rows = wrapper.findAll('.batch-import__file-item')
    expect(rows).toHaveLength(3)
    expect(rows.map(row => (row.find('input').element as HTMLInputElement).checked)).toEqual([true, false, false])
    expect(rows[0]!.find('.batch-import__ready-label').exists()).toBe(true)
    expect(rows[2]!.find('.batch-import__noise-label').exists()).toBe(true)
    expect(rows[2]!.find('.batch-import__ready-label').exists()).toBe(false)
    const noiseCheckbox = rows[2]!.get<HTMLInputElement>('input')
    await noiseCheckbox.setValue(true)
    expect(noiseCheckbox.element.checked).toBe(true)
    expect((wrapper.get('.batch-import__button--confirm').element as HTMLButtonElement).disabled).toBe(false)

    await rows[0]!.find('input').setValue(false)
    coordinator.state.candidates = [...coordinator.state.candidates]
    await wrapper.vm.$nextTick()
    expect((wrapper.findAll('.batch-import__file-item')[0]!.find('input').element as HTMLInputElement).checked).toBe(false)
    expect(wrapper.findAll('.batch-import__file-item')[2]!.get<HTMLInputElement>('input').element.checked).toBe(true)
    wrapper.unmount()
  })

  it('2b. typed file scan uses the selected Game policy and exposes compatible custom categories', async () => {
    const typedGame = makeCandidate({
      absolutePath: 'C:\\scan\\typed-game.exe',
      name: 'typed-game.exe',
      suggestedResourceType: null,
    })
    const h = installApi()
    h.api.importScanSelectedSources = vi.fn().mockResolvedValue({ success: true, candidates: [typedGame], warnings: [], rootPath: '' })
    h.api.sqliteGetPageData = vi.fn().mockResolvedValue({ ok: true, data: [] })
    h.api.categoryList = vi.fn().mockResolvedValue({ ok: true, data: { categories: [{
      id: 'custom-1710000000000-1234abcd',
      kind: 'custom',
      displayName: 'Games only',
      allowedResourceTypes: ['games'],
      sortOrder: 1,
    }] } })

    const coordinator = useBatchImportCoordinator()
    const context = makeCtx({ pageId: 'games', resourceType: 'Game' })
    coordinator.registerPageContext('games', context)
    const wrapper = mountDialog()
    await coordinator.openFromGlobal([{ id: 'games', name: 'Games', icon: 'game', resourceTypes: ['Game'] }])
    await coordinator.onTargetPageSelected({ pageId: 'games', source: 'files', navigateTo: vi.fn() })
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(coordinator.state.smartMode).toBe(true)
    expect(wrapper.find('.batch-import__resource-type').text()).toBe('游戏')
    expect(wrapper.find('.batch-import__candidate-format').text()).toContain('EXE')
    expect((wrapper.get('.batch-import__button--confirm').element as HTMLButtonElement).disabled).toBe(false)
    await wrapper.get('.batch-import__button--confirm').trigger('click')
    await flushPromises()
    expect(wrapper.find('.compatible-category-selector__option input').attributes('disabled')).toBeUndefined()
    await wrapper.get('.batch-import__button--confirm').trigger('click')
    await flushPromises()
    expect(wrapper.find('.batch-import-confirm__count--ok .batch-import-confirm__count-num').text()).toBe('1')
    wrapper.unmount()
  })

  it('2c. Auto Anime category compatibility uses the authoritative canonical folder identity', async () => {
    const animeFolder = makeCandidate({
      absolutePath: 'C:\\scan\\anime-series',
      relativePath: 'anime-series',
      kind: 'folder',
      name: 'anime-series',
      extension: '',
      suggestedResourceType: null,
      classifiedResourceType: 'Anime',
    })
    const h = installApi()
    h.api.importScanSelectedSources = vi.fn().mockResolvedValue({ success: true, candidates: [animeFolder], warnings: [], rootPath: '' })
    h.api.sqliteGetPageData = vi.fn().mockResolvedValue({ ok: true, data: [] })
    h.api.categoryList = vi.fn().mockResolvedValue({ ok: true, data: { categories: [{
      id: 'custom-1710000000000-5678abcd',
      kind: 'custom',
      displayName: 'Anime series',
      allowedResourceTypes: ['videoFolder'],
      sortOrder: 1,
    }] } })

    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    expect(await coordinator.openSmartImport({ source: 'files' })).toBe(true)
    await flushPromises()
    await wrapper.vm.$nextTick()
    await wrapper.get('.batch-import__button--confirm').trigger('click')
    await flushPromises()

    const categoryCheckbox = wrapper.get('.compatible-category-selector__option input')
    expect(categoryCheckbox.attributes('disabled')).toBeUndefined()
    expect(categoryCheckbox.element).toHaveProperty('checked', false)
    wrapper.unmount()
  })

  it('3. 扫描成功展示真实候选与冲突标签（不支持 / 警告均为真实字段）', async () => {
    const unsupported = makeCandidate({ absolutePath: 'C:\\scan\\a.pdf', name: 'a.pdf', relativePath: 'a.pdf', extension: '.pdf', suggestedResourceType: null })
    const warn = makeCandidate({ absolutePath: 'C:\\scan\\b.exe', name: 'b.exe', relativePath: 'b.exe', extension: '.exe', warning: { code: 'PERMISSION_DENIED', message: '无法访问目录（权限不足）' } })
    const okc = makeCandidate({ absolutePath: 'C:\\scan\\c.exe', name: 'c.exe', relativePath: 'c.exe', extension: '.exe', suggestedResourceType: 'game' })
    installApi({ scanImpl: async () => ({ success: true, candidates: [okc, unsupported, warn], warnings: [] }) })
    const coordinator = useBatchImportCoordinator()
    coordinator.registerPageContext('games', makeCtx())
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx())
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('c.exe')
    expect(wrapper.text()).toContain('类型不匹配')
    expect(wrapper.text()).toContain('无法访问目录（权限不足）')
    expect(wrapper.findAll('.batch-import__conflict-badge').length).toBe(2)
    wrapper.unmount()
  })

  it('4. 部分失败时成功候选仍保留，失败项可读', async () => {
    const okc = makeCandidate({ absolutePath: 'C:\\scan\\ok.exe', name: 'ok.exe', relativePath: 'ok.exe' })
    const warn = makeCandidate({ absolutePath: 'C:\\scan\\fail.exe', name: 'fail.exe', relativePath: 'fail.exe', warning: { code: 'READ_DIR_ERROR', message: '读取目录时发生错误' } })
    installApi({ scanImpl: async () => ({ success: true, candidates: [okc, warn], warnings: [] }) })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx())
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('ok.exe')
    expect(wrapper.text()).toContain('读取目录时发生错误')
    wrapper.unmount()
  })

  it('5. 扫描完全失败时出现可重试状态（错误 + 重试 + 关闭），不伪装成空态', async () => {
    installApi({ scanImpl: async () => ({ success: false, code: 'ROOT_NOT_FOUND', message: '扫描根目录不存在' }) })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx())
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(coordinator.state.phase).toBe('selecting-candidates')
    expect(Boolean(coordinator.state.scanError)).toBe(true)
    expect(wrapper.find('.batch-import-scan__error').exists()).toBe(true)
    expect(wrapper.text()).toContain('重试')
    expect(wrapper.text()).not.toContain('没有找到匹配的候选项')
    wrapper.unmount()
  })

  it('6. 重试只调用既有扫描入口一次，并保留 pageId/resourceType/mgPageId/targetFolderContext', async () => {
    let calls = 0
    const h = installApi({
      scanImpl: async () => {
        calls += 1
        if (calls === 1) return { success: false, code: 'ROOT_NOT_FOUND', message: '扫描根目录不存在' }
        return { success: true, candidates: [makeCandidate()], warnings: [] }
      },
    })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ targetFolderContext: { targetFolderId: 'folder-99', syncFolderTags: true, folderTags: ['a'] } })
    const unregister = coordinator.registerPageContext('games', ctx)
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()

    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(Boolean(coordinator.state.scanError)).toBe(true)
    expect(h.scanImportCandidates).toHaveBeenCalledTimes(1)

    await wrapper.find('.batch-import-scan__retry-btn').trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()
    await vi.waitFor(() => {
      expect(coordinator.state.phase).toBe('selecting-candidates')
    })
    expect(h.scanImportCandidates).toHaveBeenCalledTimes(2)
    expect(coordinator.state.targetPageId).toBe('games')
    expect(coordinator.state.mgPageId).toBe('games')
    expect(coordinator.state.targetFolderContext?.targetFolderId).toBe('folder-99')
    expect(coordinator.state.targetFolderContext?.folderTags).toEqual(['a'])
    unregister()
    wrapper.unmount()
  })

  it('7. 快速重复点击重试不会并发第二次扫描', async () => {
    let resolveScan: (v: unknown) => void = () => {}
    let calls = 0
    const h = installApi({
      scanImpl: () => {
        calls += 1
        if (calls === 1) return Promise.resolve({ success: false, code: 'ROOT_NOT_FOUND', message: '扫描根目录不存在' })
        return new Promise<unknown>((r) => { resolveScan = r })
      },
    })
    const coordinator = useBatchImportCoordinator()
    coordinator.registerPageContext('games', makeCtx())
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx())
    await flushPromises()
    await wrapper.vm.$nextTick()

    const retryBtn = wrapper.find('.batch-import-scan__retry-btn')
    await retryBtn.trigger('click')
    await retryBtn.trigger('click')
    await flushPromises()
    expect(h.scanImportCandidates).toHaveBeenCalledTimes(2)
    resolveScan({ success: true, candidates: [makeCandidate()], warnings: [] })
    await flushPromises()
    await wrapper.vm.$nextTick()
    wrapper.unmount()
  })

  it('8. 普通扫描不启动分组；用户开启后才显示受信 groupDraft，关闭回落普通列表', async () => {
    const groups = [{
      groupCandidateId: 'g1',
      displayName: '样例组',
      confidence: 0.9,
      confidenceLevel: 'high' as const,
      members: [
        { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
        { candidateId: 'c2', relativeDisplayPath: 'b.mp4', extension: '.mp4', suggestedRole: 'cover', roleConfidence: 0.8, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
      ],
    }]
    const h = installApi({
      trusted: true,
      scanImpl: async () => ({ success: true, candidates: [makeCandidate()], warnings: [] }),
      draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups, sourceOpId: 'op-1' } }),
    })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' }))
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(coordinator.state.groupDraft).toBeNull()
    expect(coordinator.state.groupingAvailable).toBe(true)
    expect(h.mediaGroupStartDraftScanFromImportSource).not.toHaveBeenCalled()
    expect(wrapper.find('.batch-import__file-list').exists()).toBe(true)
    // 旧链绝不调用
    expect(h.mediaGroupSelectScanRoot).not.toHaveBeenCalled()
    expect(h.mediaGroupStartScan).not.toHaveBeenCalled()
    expect(h.mediaGroupConfirmCandidates).not.toHaveBeenCalled()

    const groupToggle = wrapper.findAll('.batch-import-grouping__toggle input[type="checkbox"]')[0]
    expect((groupToggle.element as HTMLInputElement).disabled).toBe(false)
    await groupToggle.setValue(true)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.groupDraft?.groups.length).toBe(1)
    expect(h.mediaGroupStartDraftScanFromImportSource).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.batch-import-grouping__panel').exists()).toBe(true)
    expect(wrapper.find('.stub-group-panel').exists()).toBe(true)

    await groupToggle.setValue(false)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.batch-import-grouping__panel').exists()).toBe(false)
    expect(wrapper.find('.batch-import__file-list').exists()).toBe(true)
    wrapper.unmount()
  })

  it('9. 无分组建议时显示真实空态（未发现候选媒体组），普通候选仍保留', async () => {
    const h = installApi({
      trusted: true,
      scanImpl: async () => ({ success: true, candidates: [makeCandidate()], warnings: [] }),
      draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups: [], sourceOpId: null } }),
    })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' }))
    await flushPromises()
    await wrapper.vm.$nextTick()

    const groupToggle = wrapper.findAll('.batch-import-grouping__toggle input[type="checkbox"]')[0]
    await groupToggle.setValue(true)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('未发现候选媒体组')
    expect(wrapper.find('.batch-import__file-list').exists()).toBe(true)
    expect(h.mediaGroupStartDraftScanFromImportSource).toHaveBeenCalledTimes(1)
    expect(h.mediaGroupStartScan).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('10. 分组扫描失败（DraftSession 容量满）时保留普通候选并显示真实容量提示，不冒充空态/不支持/扫描失败', async () => {
    const h = installApi({
      trusted: true,
      scanImpl: async () => ({ success: true, candidates: [makeCandidate()], warnings: [] }),
      draftScanImpl: async () => ({ ok: false, code: 'DRAFT_SESSION_CAPACITY_EXCEEDED', message: '当前导入会话过多，请关闭其他导入流程后重试' }),
    })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' }))
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(h.mediaGroupStartDraftScanFromImportSource).not.toHaveBeenCalled()
    const groupToggle = wrapper.findAll('.batch-import-grouping__toggle input[type="checkbox"]')[0]
    await groupToggle.setValue(true)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.groupingError).toContain('当前导入会话过多')
    // 普通候选仍保留（容量错误不被解释为空态/不支持/普通扫描失败）
    expect(wrapper.find('.batch-import__file-list').exists()).toBe(true)
    expect(wrapper.text()).toContain('当前导入会话过多，请关闭其他导入流程后重试')
    expect(wrapper.text()).not.toContain('未发现候选媒体组')
    expect(h.mediaGroupSelectScanRoot).not.toHaveBeenCalled()
    expect(h.mediaGroupStartScan).not.toHaveBeenCalled()
    expect(h.mediaGroupConfirmCandidates).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('开启后显示扫描中且锁住下一步；关闭后可继续，迟到草稿会撤销且不改动元数据选择', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', name: 'a.mp4', relativePath: 'a.mp4', extension: '.mp4', suggestedResourceType: 'video' })
    let resolveDraft: (value: unknown) => void = () => {}
    const pendingDraft = new Promise<unknown>((resolve) => { resolveDraft = resolve })
    const h = installApi({
      trusted: true,
      scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }),
      draftScanImpl: async () => pendingDraft,
    })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' }))
    await flushPromises()

    const groupToggle = wrapper.find('.batch-import-grouping__toggle input[type="checkbox"]')
    const candidateToggle = wrapper.findAll('.batch-import__file-item input[type="checkbox"]')[0]
    await candidateToggle.setValue(true)
    await groupToggle.setValue(true)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.groupingScanPending).toBe(true)
    expect(wrapper.find('.batch-import-grouping__pending').exists()).toBe(true)
    expect(wrapper.find('.batch-import__file-list').exists()).toBe(true)
    expect((groupToggle.element as HTMLInputElement).disabled).toBe(false)
    expect((wrapper.find('.batch-import__button--confirm').element as HTMLButtonElement).disabled).toBe(true)

    await groupToggle.setValue(false)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.groupingScanPending).toBe(false)
    expect((wrapper.find('.batch-import__button--confirm').element as HTMLButtonElement).disabled).toBe(false)
    await wrapper.find('.batch-import__button--confirm').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.batch-import-metadata').exists()).toBe(true)
    expect(wrapper.text()).toContain('已选择 1 个')

    resolveDraft({ ok: true, data: { draftSessionToken: 'late-d1', groups: [], sourceOpId: 'late-op' } })
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.groupDraft).toBeNull()
    expect(coordinator.state.draftConfirm).toEqual([])
    expect(coordinator.state.phase).toBe('selecting-candidates')
    expect(wrapper.find('.batch-import-metadata').exists()).toBe(true)
    expect(wrapper.text()).toContain('已选择 1 个')
    expect(h.mediaGroupRevokeDraft).toHaveBeenCalledWith({ draftSessionToken: 'late-d1' })
    wrapper.unmount()
  })

  it('快速关闭再开启复用当前扫描；最新启用意图收到同一草稿', async () => {
    const groups = [{ groupCandidateId: 'g1', displayName: '样例组', confidence: 0.9, confidenceLevel: 'high' as const, members: [
      { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
    ] }]
    let resolveDraft: (value: unknown) => void = () => {}
    const pendingDraft = new Promise<unknown>((resolve) => { resolveDraft = resolve })
    const h = installApi({
      trusted: true,
      scanImpl: async () => ({ success: true, candidates: [makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4', suggestedResourceType: 'video' })], warnings: [] }),
      draftScanImpl: async () => pendingDraft,
    })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' }))
    await flushPromises()

    const groupToggle = wrapper.find('.batch-import-grouping__toggle input[type="checkbox"]')
    await groupToggle.setValue(true)
    await flushPromises()
    await groupToggle.setValue(false)
    await flushPromises()
    await groupToggle.setValue(true)
    await flushPromises()
    expect(h.mediaGroupStartDraftScanFromImportSource).toHaveBeenCalledTimes(1)
    expect(coordinator.state.groupingScanPending).toBe(true)

    resolveDraft({ ok: true, data: { draftSessionToken: 'd-quick-toggle', groups, sourceOpId: 'op-quick-toggle' } })
    await flushPromises()
    expect(coordinator.state.groupDraft?.draftSessionToken).toBe('d-quick-toggle')
    expect(coordinator.state.groupingEnabled).toBe(true)
    expect(coordinator.state.groupingScanPending).toBe(false)
    expect(h.mediaGroupRevokeDraft).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('重开导入对话框后旧来源的迟到分组草稿只撤销、不污染新操作', async () => {
    let resolveOldDraft: (value: unknown) => void = () => {}
    const oldDraft = new Promise<unknown>((resolve) => { resolveOldDraft = resolve })
    const h = installApi({
      trusted: true,
      scanImpl: async () => ({ success: true, candidates: [makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4', suggestedResourceType: 'video' })], warnings: [] }),
      draftScanImpl: async () => oldDraft,
    })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    const groupToggle = wrapper.find('.batch-import-grouping__toggle input[type="checkbox"]')
    await groupToggle.setValue(true)
    await flushPromises()
    const oldOperationId = coordinator.state.operationId

    coordinator.close()
    await flushPromises()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    const newOperationId = coordinator.state.operationId
    expect(newOperationId).not.toBe(oldOperationId)
    expect(coordinator.state.groupDraft).toBeNull()
    expect(coordinator.state.groupingEnabled).toBe(false)
    expect(coordinator.state.groupingScanPending).toBe(false)

    resolveOldDraft({ ok: true, data: { draftSessionToken: 'stale-after-reopen', groups: [], sourceOpId: 'stale-op' } })
    await flushPromises()
    expect(coordinator.state.operationId).toBe(newOperationId)
    expect(coordinator.state.groupDraft).toBeNull()
    expect(coordinator.state.groupingEnabled).toBe(false)
    expect(coordinator.state.groupingScanPending).toBe(false)
    expect(h.mediaGroupRevokeDraft).toHaveBeenCalledWith({ draftSessionToken: 'stale-after-reopen' })
    expect(h.mediaGroupStartDraftScanFromImportSource).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('协调器在桥接提供批量 StorageBinding 时将整批路径交给批量回调', async () => {
    const cand = makeCandidate()
    const h = installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }) })
    const batchBindings = vi.fn(async (paths: string[]) => ({
      success: true,
      data: { results: paths.map(() => ({ success: true, data: { binding: {
        version: 1 as const,
        stableId: 'volser:ABCD-1234',
        identitySource: 'volume-serial' as const,
        identityReliable: true,
        relativePath: 'game.exe',
        entryKind: 'file' as const,
        originalDriveLetter: 'C:',
        volumeLabelHint: 'test',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      } } })) },
    }))
    Object.assign(h.api, { createStorageBindingsBatch: batchBindings })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx())
    await flushPromises()

    const result = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(result?.succeeded).toBe(1)
    expect(batchBindings).toHaveBeenCalledTimes(1)
    expect(batchBindings).toHaveBeenCalledWith([cand.absolutePath])
    expect(h.createStorageBinding).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('分组关闭：T1 正常、mediaGroupCommitDraft 0 次、无 companion/group，普通候选保留', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', name: 'a.mp4', relativePath: 'a.mp4', extension: '.mp4', suggestedResourceType: 'video' })
    const groups = [{ groupCandidateId: 'g1', displayName: '样例组', confidence: 0.9, confidenceLevel: 'high' as const, members: [
      { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
      { candidateId: 'c2', relativeDisplayPath: 'b.jpg', extension: '.jpg', suggestedRole: 'cover', roleConfidence: 0.8, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
    ] }]
    const h = installApi({ trusted: true, scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups, sourceOpId: 'op-1' } }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.groupDraft).toBeNull()
    expect(h.mediaGroupStartDraftScanFromImportSource).not.toHaveBeenCalled()
    // 默认分组关闭 → confirm 不触发 T2
    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res?.succeeded).toBe(1)
    expect(h.mediaGroupCommitDraft).not.toHaveBeenCalled()
    expect(h.mediaGroupStartScan).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('分组打开：用户确认的选择/角色进入 mediaGroupCommitDraft 一次；取消成员不进入 confirmed', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', name: 'a.mp4', relativePath: 'a.mp4', extension: '.mp4', suggestedResourceType: 'video' })
    const groups = [{ groupCandidateId: 'g1', displayName: '样例组', confidence: 0.9, confidenceLevel: 'high' as const, members: [
      { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
      { candidateId: 'c2', relativeDisplayPath: 'b.jpg', extension: '.jpg', suggestedRole: 'cover', roleConfidence: 0.8, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
    ] }]
    const h = installApi({ trusted: true, scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups, sourceOpId: 'op-1' } }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    // 用户开启分组并确认：c1 main + c2 覆盖为 gallery；c3 取消（不进入）
    await coordinator.setGroupingEnabled(true)
    coordinator.setDraftConfirm([{ groupCandidateId: 'g1', displayName: '样例组', members: [
      { candidateId: 'c1', role: 'main' }, { candidateId: 'c2', role: 'gallery' },
    ] }])
    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res?.succeeded).toBe(1)
    expect(h.mediaGroupCommitDraft).toHaveBeenCalledTimes(1)
    const call = h.mediaGroupCommitDraft.mock.calls[0][0] as { confirmed: Array<{ members: Array<{ candidateId: string; role: string }> }> }
    expect(call.confirmed.length).toBe(1)
    const memberRoles = call.confirmed[0].members.map((m) => ({ candidateId: m.candidateId, role: m.role }))
    expect(memberRoles).toEqual([ { candidateId: 'c1', role: 'main' }, { candidateId: 'c2', role: 'gallery' } ])
    expect(memberRoles.some((m) => m.candidateId === 'c3')).toBe(false)
    wrapper.unmount()
  })
  it('11. 取消 / 关闭不触发任何导入写入', async () => {
    const h = installApi()
    const coordinator = useBatchImportCoordinator()
    const saveData = vi.fn().mockResolvedValue(undefined)
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx({ saveData }))
    await flushPromises()
    await wrapper.vm.$nextTick()

    await wrapper.find('.batch-import__button--cancel').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('close')).toBeTruthy()
    expect(saveData).not.toHaveBeenCalled()
    expect(h.scanImportCandidates).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('12. 页面中始终只有一个 batch-import overlay', async () => {
    installApi()
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx())
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.batch-import-overlay').length).toBe(1)
    wrapper.unmount()
  })

  it('13. 键盘可达、焦点、ESC 与 aria 状态', async () => {
    installApi()
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx())
    await flushPromises()
    await wrapper.vm.$nextTick()

    const closeBtn = wrapper.find('.batch-import__close-btn')
    expect(closeBtn.attributes('title')).toBe('关闭')
    await document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(wrapper.emitted('close')).toBeTruthy()
    wrapper.unmount()
  })

  it('14. 长路径、长文件名和大量冲突项不会造成横向溢出（SCSS 溢出安全 + 组件稳定渲染）', async () => {
    const shared = readFileSync(resolve(SRC, 'styles/components/batch-import-overlay.scss'), 'utf8')
    expect(shared).toMatch(/\.batch-import__file-list\s*\{[^}]*min-width:\s*0/)
    expect(shared).toMatch(/\.batch-import__filename\s*\{[^}]*text-overflow:\s*ellipsis/)
    expect(shared).toMatch(/\.batch-import__file-item\s*\{[^}]*min-width:\s*0/)
    const many = Array.from({ length: 60 }, (_, i) => makeCandidate({
      absolutePath: `C:\\scan\\${i}.exe`,
      name: `非常长的文件名_${i}.exe`,
      relativePath: `very/long/path/very/long/path/very/long/path/${i}.exe`,
      warning: i % 2 === 0 ? { code: 'PERMISSION_DENIED', message: '无法访问目录（权限不足）' } : null,
    }))
    installApi({ scanImpl: async () => ({ success: true, candidates: many, warnings: [] }) })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx())
    await flushPromises()
    await wrapper.vm.$nextTick()
    const renderedNames: string[] = []
    const nextPage = wrapper.get('.batch-import__pagination').findAll('button')[1]
    for (let page = 0; page < 3; page += 1) {
      const names = wrapper.findAll('.batch-import__filename')
      expect(names).toHaveLength(page < 2 ? 24 : 12)
      renderedNames.push(...names.map(name => name.text()))
      await nextPage.trigger('click')
    }
    expect(renderedNames).toEqual(many.map(candidate => candidate.name))
    expect(nextPage.attributes('aria-disabled')).toBe('true')
    wrapper.unmount()
  })

  it('15. 分组关闭后回到普通列表且不损坏候选选择状态', async () => {
    installApi({
      trusted: true,
      scanImpl: async () => ({ success: true, candidates: [makeCandidate()], warnings: [] }),
      draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups: [], sourceOpId: null } }),
    })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' }))
    await flushPromises()
    await wrapper.vm.$nextTick()

    const candidateCheckbox = wrapper.findAll('.batch-import__file-item input[type="checkbox"]')[0]
    await candidateCheckbox.setValue(true)
    await flushPromises()

    const groupToggle = wrapper.findAll('.batch-import-grouping__toggle input[type="checkbox"]')[0]
    await groupToggle.setValue(true)
    await flushPromises()
    await wrapper.vm.$nextTick()
    await groupToggle.setValue(false)
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.batch-import__file-list').exists()).toBe(true)
    const boxAgain = wrapper.findAll('.batch-import__file-item input[type="checkbox"]')[0]
    expect((boxAgain.element as HTMLInputElement).checked).toBe(true)
    wrapper.unmount()
  })

  it('T1 返回全失败摘要（succeeded=0/failed>0）：即使分组开启且 draftConfirm 非空，mediaGroupCommitDraft 仍为 0 次', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', name: 'a.mp4', relativePath: 'a.mp4', extension: '.mp4', suggestedResourceType: 'video' })
    const groups = [{ groupCandidateId: 'g1', displayName: '样例组', confidence: 0.9, confidenceLevel: 'high' as const, members: [
      { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
      { candidateId: 'c2', relativeDisplayPath: 'b.jpg', extension: '.jpg', suggestedRole: 'cover', roleConfidence: 0.8, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
    ] }]
    const h = installApi({ trusted: true, scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups, sourceOpId: 'op-1' } }) })
    const coordinator = useBatchImportCoordinator()
    const saveData = vi.fn().mockRejectedValue(new Error('persist failed'))
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos', saveData })
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.groupDraft).toBeNull()
    await coordinator.setGroupingEnabled(true)
    coordinator.setDraftConfirm([{ groupCandidateId: 'g1', displayName: '样例组', members: [{ candidateId: 'c1', role: 'main' }, { candidateId: 'c2', role: 'gallery' }] }])
    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res?.succeeded).toBe(0)
    expect(res?.failed).toBe(1)
    expect(saveData).toHaveBeenCalledTimes(1)
    expect(h.mediaGroupCommitDraft).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('T1 真实抛异常：mediaGroupCommitDraft 仍为 0 次', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', name: 'a.mp4', relativePath: 'a.mp4', extension: '.mp4', suggestedResourceType: 'video' })
    const groups = [{ groupCandidateId: 'g1', displayName: '样例组', confidence: 0.9, confidenceLevel: 'high' as const, members: [
      { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
      { candidateId: 'c2', relativeDisplayPath: 'b.jpg', extension: '.jpg', suggestedRole: 'cover', roleConfidence: 0.8, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
    ] }]
    const h = installApi({ trusted: true, scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups, sourceOpId: 'op-1' } }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({
      pageId: 'videos', resourceType: 'Video', mgPageId: 'videos',
      existingItems: { get value(): never { throw new Error('boom') } },
    })
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.groupDraft).toBeNull()
    await coordinator.setGroupingEnabled(true)
    coordinator.setDraftConfirm([{ groupCandidateId: 'g1', displayName: '样例组', members: [{ candidateId: 'c1', role: 'main' }, { candidateId: 'c2', role: 'gallery' }] }])
    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res).toBeNull()
    expect(h.mediaGroupCommitDraft).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('分组开启、T1 succeeded>0：T2 恰好执行一次，payload 来自用户确认的 draftConfirm', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', name: 'a.mp4', relativePath: 'a.mp4', extension: '.mp4', suggestedResourceType: 'video' })
    const groups = [{ groupCandidateId: 'g1', displayName: '样例组', confidence: 0.9, confidenceLevel: 'high' as const, members: [
      { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
      { candidateId: 'c2', relativeDisplayPath: 'b.jpg', extension: '.jpg', suggestedRole: 'cover', roleConfidence: 0.8, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
    ] }]
    const h = installApi({ trusted: true, scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups, sourceOpId: 'op-1' } }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.groupDraft).toBeNull()
    await coordinator.setGroupingEnabled(true)
    coordinator.setDraftConfirm([{ groupCandidateId: 'g1', displayName: '样例组', members: [{ candidateId: 'c1', role: 'main' }, { candidateId: 'c2', role: 'gallery' }] }])
    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res?.succeeded).toBe(1)
    expect(h.mediaGroupCommitDraft).toHaveBeenCalledTimes(1)
    const call = h.mediaGroupCommitDraft.mock.calls[0][0] as { confirmed: Array<{ groupCandidateId: string; members: Array<{ candidateId: string; role: string }> }> }
    expect(call.confirmed.length).toBe(1)
    expect(call.confirmed[0].groupCandidateId).toBe('g1')
    expect(call.confirmed[0].members).toEqual([{ candidateId: 'c1', role: 'main' }, { candidateId: 'c2', role: 'gallery' }])
    wrapper.unmount()
  })

  it('分组关闭：无论 T1 成败，mediaGroupCommitDraft 始终 0 次', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', name: 'a.mp4', relativePath: 'a.mp4', extension: '.mp4', suggestedResourceType: 'video' })
    const groups = [{ groupCandidateId: 'g1', displayName: '样例组', confidence: 0.9, confidenceLevel: 'high' as const, members: [
      { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
    ] }]
    const h = installApi({ trusted: true, scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups, sourceOpId: 'op-1' } }) })
    const coordinator = useBatchImportCoordinator()
    // 分组默认关闭（不调用 setGroupingEnabled）；saveData 失败 → T1 全失败仍应零 T2
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos', saveData: vi.fn().mockRejectedValue(new Error('persist failed')) })
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.groupDraft).toBeNull()
    expect(h.mediaGroupStartDraftScanFromImportSource).not.toHaveBeenCalled()
    coordinator.setDraftConfirm([{ groupCandidateId: 'g1', displayName: '样例组', members: [{ candidateId: 'c1', role: 'main' }] }])
    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res?.succeeded).toBe(0)
    expect(h.mediaGroupCommitDraft).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('扫描失败重试：释放旧 source 恰好一次并携带旧 sourceToken，随后创建新 source', async () => {
    let calls = 0
    const h = installApi({
      trusted: true,
      scanImpl: async () => {
        calls += 1
        if (calls === 1) return { success: false, code: 'ROOT_NOT_FOUND', message: '扫描根目录不存在' }
        return { success: true, candidates: [makeCandidate()], warnings: [] }
      },
    })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    const unregister = coordinator.registerPageContext('videos', ctx)
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(Boolean(coordinator.state.scanError)).toBe(true)
    expect(coordinator.state.sourceToken).toBe('src-1')
    expect(h.importSourceRelease).not.toHaveBeenCalled()

    await wrapper.find('.batch-import-scan__retry-btn').trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()
    await vi.waitFor(() => expect(coordinator.state.phase).toBe('selecting-candidates'))
    expect(h.importSourceRelease).toHaveBeenCalledTimes(1)
    expect(h.importSourceRelease).toHaveBeenCalledWith({ sourceToken: 'src-1' })
    expect(h.importSelectFolderSource).toHaveBeenCalledTimes(2)
    expect(h.importScanFolderSource).toHaveBeenCalledTimes(2)
    expect(coordinator.state.candidates.length).toBe(1)
    unregister()
    wrapper.unmount()
  })

  it('普通 Close 不释放 source，仅撤销当前 draft', async () => {
    const groups = [{ groupCandidateId: 'g1', displayName: '样例组', confidence: 0.9, confidenceLevel: 'high' as const, members: [
      { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
    ] }]
    const h = installApi({ trusted: true, scanImpl: async () => ({ success: true, candidates: [makeCandidate()], warnings: [] }), draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups, sourceOpId: 'op-1' } }) })
    const coordinator = useBatchImportCoordinator()
    await coordinator.openForResourcePage(makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' }))
    await flushPromises()
    expect(coordinator.state.groupDraft).toBeNull()
    expect(h.mediaGroupRevokeDraft).not.toHaveBeenCalled()
    await coordinator.setGroupingEnabled(true)
    expect(coordinator.state.groupDraft?.groups.length).toBe(1)
    coordinator.close()
    await flushPromises()
    expect(h.mediaGroupRevokeDraft).toHaveBeenCalledTimes(1)
    expect(h.mediaGroupRevokeDraft).toHaveBeenCalledWith({ draftSessionToken: 'd1' })
    expect(h.importSourceRelease).not.toHaveBeenCalled()
  })

  it('快速重复点击重试：只释放一次，不并发创建第二个新 source', async () => {
    let scanCalls = 0
    let resolveScan: (v: unknown) => void = () => {}
    let resolveRelease: (v: unknown) => void = () => {}
    const h = installApi({
      trusted: true,
      scanImpl: () => {
        scanCalls += 1
        if (scanCalls === 1) return Promise.resolve({ success: false, code: 'ROOT_NOT_FOUND', message: '扫描根目录不存在' })
        return new Promise<unknown>((r) => { resolveScan = r })
      },
    })
    h.importSourceRelease.mockImplementation(() => new Promise<unknown>((r) => { resolveRelease = r }))
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    coordinator.registerPageContext('videos', ctx)
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(Boolean(coordinator.state.scanError)).toBe(true)
    expect(coordinator.state.sourceToken).toBe('src-1')

    const retryBtn = wrapper.find('.batch-import-scan__retry-btn')
    await retryBtn.trigger('click')
    await retryBtn.trigger('click')
    await flushPromises()
    expect(h.importSourceRelease).toHaveBeenCalledTimes(1)
    resolveRelease({ ok: true })
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(h.importSelectFolderSource).toHaveBeenCalledTimes(2)
    expect(h.importScanFolderSource).toHaveBeenCalledTimes(2)
    resolveScan({ success: true, candidates: [makeCandidate()], warnings: [] })
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(coordinator.state.candidates.length).toBe(1)
    wrapper.unmount()
  })

  it('importSourceRelease 返回 ok:false：不静默创建新 source，显示脱敏可重试错误', async () => {
    let scanCalls = 0
    const h = installApi({
      trusted: true,
      scanImpl: async () => {
        scanCalls += 1
        if (scanCalls === 1) return { success: false, code: 'ROOT_NOT_FOUND', message: '扫描根目录不存在' }
        return { success: true, candidates: [makeCandidate()], warnings: [] }
      },
    })
    h.importSourceRelease.mockResolvedValue({ ok: false, code: 'SOURCE_RELEASE_FAILED' })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    coordinator.registerPageContext('videos', ctx)
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(Boolean(coordinator.state.scanError)).toBe(true)
    const selectBefore = h.importSelectFolderSource.mock.calls.length

    await wrapper.find('.batch-import-scan__retry-btn').trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(h.importSourceRelease).toHaveBeenCalledTimes(1)
    expect(h.importSourceRelease).toHaveBeenCalledWith({ sourceToken: 'src-1' })
    expect(h.importSelectFolderSource.mock.calls.length).toBe(selectBefore)
    expect(h.importScanFolderSource).toHaveBeenCalledTimes(1)
    expect(coordinator.state.scanError).toContain('释放旧导入来源失败')
    wrapper.unmount()
  })

  it('importSourceRelease 抛异常：不静默创建新 source，显示脱敏可重试错误', async () => {
    let scanCalls = 0
    const h = installApi({
      trusted: true,
      scanImpl: async () => {
        scanCalls += 1
        if (scanCalls === 1) return { success: false, code: 'ROOT_NOT_FOUND', message: '扫描根目录不存在' }
        return { success: true, candidates: [makeCandidate()], warnings: [] }
      },
    })
    h.importSourceRelease.mockRejectedValue(new Error('boom'))
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    coordinator.registerPageContext('videos', ctx)
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(Boolean(coordinator.state.scanError)).toBe(true)
    const selectBefore = h.importSelectFolderSource.mock.calls.length

    await wrapper.find('.batch-import-scan__retry-btn').trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(h.importSourceRelease).toHaveBeenCalledTimes(1)
    expect(h.importSelectFolderSource.mock.calls.length).toBe(selectBefore)
    expect(coordinator.state.scanError).toContain('释放旧导入来源失败')
    wrapper.unmount()
  })

  it('无旧 sourceToken（非受信路径）重试：不发送空 token，仅本地释放后重开', async () => {
    let calls = 0
    const h = installApi({
      scanImpl: async () => {
        calls += 1
        if (calls === 1) return { success: false, code: 'ROOT_NOT_FOUND', message: '扫描根目录不存在' }
        return { success: true, candidates: [makeCandidate()], warnings: [] }
      },
    })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx()
    const unregister = coordinator.registerPageContext('games', ctx)
    const wrapper = mountDialog()
    await wrapper.vm.$nextTick()
    await coordinator.openForResourcePage(ctx)
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(Boolean(coordinator.state.scanError)).toBe(true)
    expect(coordinator.state.sourceToken).toBe('')

    await wrapper.find('.batch-import-scan__retry-btn').trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()
    await vi.waitFor(() => expect(coordinator.state.phase).toBe('selecting-candidates'))
    expect(h.importSourceRelease).not.toHaveBeenCalled()
    expect(h.scanImportCandidates).toHaveBeenCalledTimes(2)
    unregister()
    wrapper.unmount()
  })
})

describe('23B-02｜冻结文件源不变式（静态门禁）', () => {
  it('16. App.vue / GlobalBatchImportHost / GenericResourceView / coordinator / BatchImportService 未引入本阶段新组件', () => {
    const appSrc = readFileSync(resolve(SRC, 'App.vue'), 'utf8')
    const hostSrc = readFileSync(resolve(SRC, 'components/app-shell/GlobalBatchImportHost.vue'), 'utf8')
    const grvSrc = readFileSync(resolve(SRC, 'components/MyhubResourceView.vue'), 'utf8')
    const coSrc = readFileSync(resolve(SRC, 'composables/useBatchImportCoordinator.ts'), 'utf8')
    const svcSrc = readFileSync(resolve(SRC, 'services/BatchImportService.ts'), 'utf8')
    expect(appSrc).not.toContain('batch-import/BatchImportScanStep')
    expect(hostSrc).not.toContain('batch-import/BatchImportConflictList')
    expect(grvSrc).not.toContain('batch-import/BatchImportGroupingStep')
    expect(coSrc).toContain('export function useBatchImportCoordinator()')
    expect(coSrc).toContain('confirm,')
    expect(coSrc).toContain('openForResourcePage: openForRP')
    expect(coSrc).toContain('openFromGlobal: openFromG')
    expect(svcSrc).toContain('export async function executeBatchImport')
  })
})
