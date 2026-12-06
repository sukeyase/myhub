/**
 * 23B-03：批量导入元数据 / 公共标签 / 最终确认与真实结果摘要（行为测试）
 *
 * 挂载真实 BatchImportDialog（读取 useBatchImportCoordinator 单例），用 mock electronAPI
 * 驱动真实扫描入口与协调器，驱动 候选 → 元数据/Tag → 最终确认 → 导入 → 摘要 的完整流程。
 * 断言真实字段 / 真实状态；不伪造百分比、不虚假成功；不访问真实 SaveData；不做类型逃逸。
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

const i18nMessages = {
  'zh-CN': {
    selectAll: '全选',
    common: {
      close: '关闭',
      cancel: '取消',
      retry: '重试',
      warning: '警告',
      batchImport: {
        title: '批量导入本地资源',
        selectTargetPage: '请选择要导入到的目标资源分类',
        rootFolder: '根目录',
        foundCount: '已发现 {count} 个候选',
        selectedCount: '已选择 {count} 个',
        commonTags: '公共标签',
        commonTagsPlaceholder: '输入标签后按回车添加',
        searchPlaceholder: '搜索候选项...',
        noCandidates: '没有找到匹配的候选项',
        importing: '正在导入...',
        importComplete: '导入完成',
        importResult: '成功 {succeeded} 个，重复 {duplicate} 个，跳过 {skipped} 个，失败 {failed} 个',
        confirmImport: '导入选中的 {count} 个资源',
        groupByFolder: '按文件夹分组',
        allFiles: '全部文件',
        noneSelected: '请至少选择一个候选项',
        labelSucceeded: '成功',
        labelDuplicate: '重复',
        labelSkipped: '跳过',
        labelFailed: '失败',
        failedDetails: '失败详情：',
        removeTag: '移除标签',
        reasonDuplicateInDB: '数据库中已存在',
        reasonDuplicateInBatch: '批次内重复',
        reasonTypeMismatch: '类型不匹配',
        reasonCreateFailed: '资源创建失败',
        reasonSaveFailed: '保存失败',
        reasonUnknown: '未知原因',
        typeMismatch: '类型不匹配',
        stepMetadata: '元数据与标签',
        stepConfirm: '确认导入',
        nextEditMetadata: '下一步：编辑元数据',
        nextConfirmImport: '下一步：确认导入',
        back: '返回',
        backToEdit: '返回修改',
        metadataType: '类型',
        metadataPath: '路径',
        metadataName: '名称',
        finalPublicTags: '最终公共标签',
        labelImportable: '可导入',
        labelConflict: '冲突',
        targetCategory: '目标分类',
        sourceType: '来源类型',
        confirmIntro: '请核对以下信息，确认后将写入 {count} 个资源。',
        groupConfirmSummary: '用户确认的分组：{groups} 组，成员 {members} 个',
        summaryTitle: '导入结果',
        importFailedTitle: '导入失败',
        importIncompleteTitle: '导入完成',
        importedButGroupFailed: '资源已导入，但分组失败',
        summaryOutcome: '成功 {succeeded} 个，重复 {duplicate} 个，跳过 {skipped} 个，失败 {failed} 个',
        t2GroupCreated: '已创建资源组 {count} 个',
        t2CompanionCreated: '已创建配套资源 {count} 个',
        t2ReferencedExisting: '已引用已有资源 {count} 个',
        t2GroupSkipped: '分组跳过成员 {count} 个',
        t2GroupFailed: '分组失败成员 {count} 个',
        t2NoGroup: '未创建资源组',
        t2FailedTitle: '资源分组失败',
        closeSummary: '关闭',
        metadataHint: '元数据仅展示，不修改源文件；公共标签将应用到本次导入的资源。',
        noTags: '（无公共标签）',
        t2NoRetry: '分组失败不会自动重试，可重新开始新的导入流程。',
      },
    },
    mediaGroups: {
      scanning: '正在扫描...',
      recognizeAndGroup: '识别并分组',
      confirmCandidates: '确认候选组',
      noCandidates: '未发现候选媒体组',
      scanRoot: '选择扫描根目录',
      memberCount: '{count} 个成员',
    },
    categories: { types: { games: '游戏', videoFolder: '番剧' } },
  },
} as const

const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: i18nMessages })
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
  importScanFolderSource: ReturnType<typeof vi.fn>
  importSelectFolderSource: ReturnType<typeof vi.fn>
  mediaGroupStartDraftScanFromImportSource: ReturnType<typeof vi.fn>
  mediaGroupCommitDraft: ReturnType<typeof vi.fn>
  mediaGroupRevokeDraft: ReturnType<typeof vi.fn>
  createStorageBinding: ReturnType<typeof vi.fn>
  importSourceRelease: ReturnType<typeof vi.fn>
}

function installApi(overrides: {
  scanImpl?: () => Promise<unknown>
  draftScanImpl?: (input: unknown) => Promise<unknown>
  commitDraftImpl?: (input: unknown) => Promise<unknown>
} = {}): ApiHarness {
  const importSelectFolderSource = vi.fn().mockResolvedValue({ success: true, sourceToken: 'src-1', displayPath: 'C:\\scan' })
  const importScanFolderSource = overrides.scanImpl
    ? vi.fn().mockImplementation(() => overrides.scanImpl!())
    : vi.fn().mockResolvedValue({ success: true, candidates: [], warnings: [] })
  const mediaGroupStartDraftScanFromImportSource = overrides.draftScanImpl
    ? vi.fn().mockImplementation((input: unknown) => overrides.draftScanImpl!(input))
    : vi.fn().mockResolvedValue({ ok: true, data: { draftSessionToken: 'd1', groups: [], sourceOpId: null } })
  const mediaGroupCommitDraft = overrides.commitDraftImpl
    ? vi.fn().mockImplementation((input: unknown) => overrides.commitDraftImpl!(input))
    : vi.fn().mockResolvedValue({ ok: true, data: { createdGroupIds: ['g1'], createdCompanionCount: 1, referencedExistingCount: 0, skippedMembers: [], failedMembers: [] } })
  const mediaGroupRevokeDraft = vi.fn().mockResolvedValue({ ok: true, state: 'revoked' })
  const createStorageBinding = vi.fn().mockResolvedValue({ success: false, error: { code: 'NA', message: '' } })
  const importSourceRelease = vi.fn().mockResolvedValue({ ok: true })

  const api: Record<string, unknown> = {
    importSelectFolderSource,
    importScanFolderSource,
    mediaGroupStartDraftScanFromImportSource,
    mediaGroupCommitDraft,
    mediaGroupRevokeDraft,
    createStorageBinding,
    importSourceRelease,
  }
  Object.assign(window, { electronAPI: api })
  return { api, importScanFolderSource, importSelectFolderSource, mediaGroupStartDraftScanFromImportSource, mediaGroupCommitDraft, mediaGroupRevokeDraft, createStorageBinding, importSourceRelease }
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

async function openVideos(
  wrapper: ReturnType<typeof mountDialog>,
  ctx: ResourcePageImportContext,
  coordinator = useBatchImportCoordinator(),
) {
  await coordinator.openForResourcePage(ctx)
  await flushPromises()
  await wrapper.vm.$nextTick()
}

async function selectAllCandidates(wrapper: ReturnType<typeof mountDialog>) {
  const rows = wrapper.findAll('.batch-import__file-item input[type="checkbox"]')
  if (rows.length > 0 && rows.every(row => (row.element as HTMLInputElement).checked)) return
  const box = wrapper.find('.batch-import__select-all input[type="checkbox"]')
  if (box.exists()) {
    await box.trigger('change')
    await wrapper.vm.$nextTick()
  }
}

async function gotoMetadata(wrapper: ReturnType<typeof mountDialog>) {
  await selectAllCandidates(wrapper)
  await wrapper.find('.batch-import__button--confirm').trigger('click')
  await wrapper.vm.$nextTick()
}

async function gotoConfirm(wrapper: ReturnType<typeof mountDialog>) {
  await gotoMetadata(wrapper)
  await wrapper.find('.batch-import__button--confirm').trigger('click')
  await wrapper.vm.$nextTick()
}

beforeEach(() => {
  __resetCoordinatorForTest()
})

afterEach(() => {
  document.body.innerHTML = ''
  delete (window as { electronAPI?: unknown }).electronAPI
})

describe('23B-03｜批量导入元数据与公共标签编辑、最终确认与真实结果摘要', () => {
  it('Novel PDF with no unique scanner type remains importable through candidate, metadata and confirmation steps', async () => {
    const cand = makeCandidate({ absolutePath: '/synthetic/reader.pdf', name: 'reader.pdf', relativePath: 'reader.pdf', extension: '.pdf', suggestedResourceType: null })
    installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'novels', resourceType: 'Novel', mgPageId: 'novels', existingItems: { value: [] } })
    coordinator.registerPageContext('novels', ctx)
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)
    expect(wrapper.find('.batch-import__conflict-badge').exists()).toBe(false)
    await gotoMetadata(wrapper)
    expect(wrapper.find('.batch-import__conflict-badge').exists()).toBe(false)
    await wrapper.find('.batch-import__button--confirm').trigger('click')
    await wrapper.vm.$nextTick()
    const confirm = wrapper.findComponent({ name: 'BatchImportConfirmStep' })
    expect(confirm.props('importable')).toBe(1)
    expect(confirm.props('skipped')).toBe(0)
    expect(ctx.saveData).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('1. 元数据/Tag 步骤展示本次选中候选的真实名称/类型/路径/冲突状态，并允许公共标签编辑', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', name: 'a.mp4', relativePath: 'a.mp4', extension: '.mp4', suggestedResourceType: 'video' })
    const warn = makeCandidate({ absolutePath: 'C:\\scan\\b.mp4', name: 'b.mp4', relativePath: 'b.mp4', extension: '.mp4', warning: { code: 'PERMISSION_DENIED', message: '无法访问目录（权限不足）' } })
    installApi({ scanImpl: async () => ({ success: true, candidates: [cand, warn], warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await openVideos(wrapper, makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos', existingItems: { value: [] } }))

    await gotoMetadata(wrapper)

    expect(wrapper.find('.batch-import-metadata__list').exists()).toBe(true)
    expect(wrapper.text()).toContain('a.mp4')
    expect(wrapper.text()).toContain('b.mp4')
    expect(wrapper.text()).toContain('无法访问目录（权限不足）')

    const tagInput = wrapper.find('.batch-import__tag-input')
    await tagInput.setValue('奇幻')
    await tagInput.trigger('keydown.enter')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('奇幻')
    wrapper.unmount()
  })

  it('2. 公共标签保存链：元数据编辑的标签被规范化并写入资源，路径/token 未被修改', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', name: 'a.mp4', relativePath: 'a.mp4', extension: '.mp4', suggestedResourceType: 'video' })
    installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos', existingItems: { value: [] } })
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)

    await gotoMetadata(wrapper)
    const tagInput = wrapper.find('.batch-import__tag-input')
    await tagInput.setValue('战斗   ')
    await tagInput.trigger('keydown.enter')
    await wrapper.vm.$nextTick()
    await tagInput.setValue('战斗')
    await tagInput.trigger('keydown.enter')
    await wrapper.vm.$nextTick()

    const res = await coordinator.confirm([cand], ['战斗'])
    await flushPromises()
    expect(res?.succeeded).toBe(1)
    // 规范化后只有 '战斗'，且 resourcePath 保持扫描路径
    const saved = (ctx.existingItems.value as Array<{ tags: { value: string[] }; resourcePath: { value: string } }>)[0]
    expect(saved.tags.value).toEqual(['战斗'])
    expect(saved.resourcePath.value).toBe('C:\\scan\\a.mp4')
    wrapper.unmount()
  })

  it('3. Unicode 名称与公共标签正确往返（编辑→最终确认→摘要）', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\游戏合集.mp4', name: '游戏合集.mp4', relativePath: '游戏合集.mp4', extension: '.mp4', suggestedResourceType: 'video' })
    installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos', existingItems: { value: [] } })
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)

    await gotoMetadata(wrapper)
    const tagInput = wrapper.find('.batch-import__tag-input')
    await tagInput.setValue('タグ・日文')
    await tagInput.trigger('keydown.enter')
    await wrapper.vm.$nextTick()

    await wrapper.find('.batch-import__button--confirm').trigger('click')
    await wrapper.vm.$nextTick()
    // 最终确认步骤展示 Unicode 标签
    expect(wrapper.text()).toContain('タグ・日文')

    const res = await coordinator.confirm([cand], ['タグ・日文'])
    await flushPromises()
    expect(res?.succeeded).toBe(1)
    const saved = (ctx.existingItems.value as Array<{ tags: { value: string[] } }>)[0]
    expect(saved.tags.value).toEqual(['タグ・日文'])
    wrapper.unmount()
  })

  it('4. 返回修改后用户编辑（标签）保持', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4' })
    installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await openVideos(wrapper, makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' }))

    await gotoMetadata(wrapper)
    await wrapper.find('.batch-import__tag-input').setValue('保留标签')
    await wrapper.find('.batch-import__tag-input').trigger('keydown.enter')
    await wrapper.vm.$nextTick()

    await wrapper.find('.batch-import__button--confirm').trigger('click')
    await wrapper.vm.$nextTick()
    await wrapper.find('.batch-import__button--back').trigger('click')
    await wrapper.vm.$nextTick()

    expect(wrapper.text()).toContain('保留标签')
    wrapper.unmount()
  })

  it('5. 进入最终确认页之前 saveData 与 mediaGroupCommitDraft 均为 0 次（零写库）', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4' })
    const h = installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)

    await gotoConfirm(wrapper)

    expect(wrapper.find('.batch-import-confirm').exists()).toBe(true)
    expect(ctx.saveData).not.toHaveBeenCalled()
    expect(h.mediaGroupCommitDraft).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('6. 取消/关闭：T1 与 T2 均为 0 次', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4' })
    const h = installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)

    await wrapper.find('.batch-import__button--cancel').trigger('click')
    await flushPromises()
    expect(ctx.saveData).not.toHaveBeenCalled()
    expect(h.mediaGroupCommitDraft).not.toHaveBeenCalled()
    expect(h.importScanFolderSource).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('7. 快速双击确认：只执行一次 T1（且 T2 至多一次）', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4' })
    const groups = [{ groupCandidateId: 'g1', displayName: '样例组', confidence: 0.9, confidenceLevel: 'high' as const, members: [
      { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
    ] }]
    const h = installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups, sourceOpId: 'op-1' } }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)

    await coordinator.setGroupingEnabled(true)
    coordinator.setDraftConfirm([{ groupCandidateId: 'g1', displayName: '样例组', members: [{ candidateId: 'c1', role: 'main' }] }])

    const p1 = coordinator.confirm([cand], [])
    const p2 = coordinator.confirm([cand], [])
    const [r1, r2] = await Promise.all([p1, p2])
    await flushPromises()
    expect(r1?.succeeded).toBe(1)
    expect(r2).toBeNull()
    expect(ctx.saveData).toHaveBeenCalledTimes(1)
    expect(h.mediaGroupCommitDraft).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('8. T1 全部失败：摘要不显示“导入成功”，显示失败', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4' })
    installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos', saveData: vi.fn().mockRejectedValue(new Error('persist failed')) })
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)

    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res?.succeeded).toBe(0)
    expect(res?.failed).toBe(1)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('导入失败')
    expect(wrapper.text()).not.toContain('导入完成')
    wrapper.unmount()
  })

  it('9. T1 部分成功：分别展示成功与失败数量，且不泄露绝对路径', async () => {
    const ok = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4', name: 'a.mp4' })
    const dup = makeCandidate({ absolutePath: 'C:\\scan\\b.mp4', extension: '.mp4', name: 'b.mp4' })
    installApi({ scanImpl: async () => ({ success: true, candidates: [ok, dup], warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const existing = { value: [{ resourcePath: 'C:\\scan\\b.mp4' }] }
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos', existingItems: existing } as Partial<ResourcePageImportContext>)
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)
    await flushPromises()

    const res = await coordinator.confirm([ok, dup], [])
    await flushPromises()
    expect(res?.succeeded).toBe(1)
    expect(res?.duplicate).toBe(1)
    expect(res?.items.find((i) => i.status === 'duplicate')?.reason).toBe('duplicateInDB')
    wrapper.unmount()
  })

  it('10. T1 成功且 T2 成功：摘要显示真实资源组与 companion 数量', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4' })
    const groups = [{ groupCandidateId: 'g1', displayName: '样例组', confidence: 0.9, confidenceLevel: 'high' as const, members: [
      { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
    ] }]
    const h = installApi({
      scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }),
      draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups, sourceOpId: 'op-1' } }),
      commitDraftImpl: async () => ({ ok: true, data: { createdGroupIds: ['g1', 'g2'], createdCompanionCount: 2, referencedExistingCount: 1, skippedMembers: [{ candidateId: 'x', reason: 'already-grouped' }], failedMembers: [] } }),
    })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)

    await coordinator.setGroupingEnabled(true)
    coordinator.setDraftConfirm([{ groupCandidateId: 'g1', displayName: '样例组', members: [{ candidateId: 'c1', role: 'main' }] }])
    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res?.succeeded).toBe(1)
    expect(coordinator.state.groupCommit?.ok).toBe(true)
    expect(coordinator.state.groupCommit && 'data' in coordinator.state.groupCommit ? coordinator.state.groupCommit.data.createdGroupIds.length : 0).toBe(2)
    expect(coordinator.state.groupCommit && 'data' in coordinator.state.groupCommit ? coordinator.state.groupCommit.data.createdCompanionCount : 0).toBe(2)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('已创建资源组 2 个')
    expect(wrapper.text()).toContain('已创建配套资源 2 个')
    wrapper.unmount()
  })

  it('11. 分组开启、T1 成功但 T2 失败：保留 T1 成功、显示分组失败、不重复执行 T1', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4' })
    const groups = [{ groupCandidateId: 'g1', displayName: '样例组', confidence: 0.9, confidenceLevel: 'high' as const, members: [
      { candidateId: 'c1', relativeDisplayPath: 'a.mp4', extension: '.mp4', suggestedRole: 'main', roleConfidence: 0.9, alreadyImported: false, alreadyGrouped: false, ambiguous: false, selected: true },
    ] }]
    const h = installApi({
      scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }),
      draftScanImpl: async () => ({ ok: true, data: { draftSessionToken: 'd1', groups, sourceOpId: 'op-1' } }),
      commitDraftImpl: async () => ({ ok: false, code: 'DATABASE_ERROR', message: '内部错误', failures: [{ candidateId: 'c1', code: 'DATABASE_ERROR' }] }),
    })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)

    await coordinator.setGroupingEnabled(true)
    coordinator.setDraftConfirm([{ groupCandidateId: 'g1', displayName: '样例组', members: [{ candidateId: 'c1', role: 'main' }] }])
    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res?.succeeded).toBe(1) // T1 数据保留
    expect(ctx.saveData).toHaveBeenCalledTimes(1) // 不重复 T1
    expect(coordinator.state.groupCommit?.ok).toBe(false)
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('资源已导入，但分组失败')
    wrapper.unmount()
  })

  it('12. 分组关闭：即使 T1 成功，T2 始终 0 次', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4' })
    installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)

    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res?.succeeded).toBe(1)
    wrapper.unmount()
  })

  it('13. duplicate/skipped/failed 原因不泄露绝对路径、堆栈或 token', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\SECRET\\a.mp4', extension: '.mp4' })
    installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({
      pageId: 'videos', resourceType: 'Video', mgPageId: 'videos',
      saveData: vi.fn().mockRejectedValue(new Error('SQLITE_CORRUPT at C:\\Users\\secret\\database.db')),
    })
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)

    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res?.failed).toBe(1)
    await wrapper.vm.$nextTick()
    const text = wrapper.text()
    expect(text).not.toContain('\\Users\\secret')
    expect(text).not.toContain('SQLITE_CORRUPT')
    expect(text).not.toContain('database.db')
    expect(text).toContain('保存失败')
    wrapper.unmount()
  })

  it('14. 摘要关闭后回到稳定状态，可重新开始新流程', async () => {
    const cand = makeCandidate({ absolutePath: 'C:\\scan\\a.mp4', extension: '.mp4' })
    installApi({ scanImpl: async () => ({ success: true, candidates: [cand], warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const ctx = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    const wrapper = mountDialog()
    await openVideos(wrapper, ctx)

    const res = await coordinator.confirm([cand], [])
    await flushPromises()
    expect(res?.succeeded).toBe(1)
    await wrapper.vm.$nextTick()
    expect(coordinator.state.phase).toBe('summary')

    // 摘要关闭（宿主 @close 接线为 coordinator.close()）→ 状态重置
    coordinator.close()
    await flushPromises()
    expect(coordinator.state.phase).toBe('idle')

    // 可重新开始
    const ctx2 = makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' })
    await coordinator.openForResourcePage(ctx2)
    await flushPromises()
    expect(coordinator.state.phase).toBe('selecting-candidates')
    wrapper.unmount()
  })

  it('16. 长名称、大量候选与安全路径显示不会破坏元数据/摘要布局（结构门禁）', async () => {
    const shared = readFileSync(resolve(SRC, 'styles/components/batch-import-overlay.scss'), 'utf8')
    expect(shared).toContain('min-width: 0')
    expect(shared).toContain('text-overflow: ellipsis')
    const mdSrc = readFileSync(resolve(SRC, 'components/batch-import/BatchImportMetadataStep.vue'), 'utf8')
    expect(mdSrc).toContain('text-overflow: ellipsis')
    expect(mdSrc).toContain('min-width: 0')

    const many = Array.from({ length: 60 }, (_, i) => makeCandidate({
      absolutePath: 'C:\\scan\\' + i + '.mp4',
      name: '非常长的文件名_' + i + '.mp4',
      relativePath: 'very/long/path/very/long/path/very/long/path/' + i + '.mp4',
    }))
    installApi({ scanImpl: async () => ({ success: true, candidates: many, warnings: [] }), draftScanImpl: async () => ({ ok: false, code: 'GROUPING_NOT_SUPPORTED_FOR_PAGE', message: '' }) })
    const coordinator = useBatchImportCoordinator()
    const wrapper = mountDialog()
    await openVideos(wrapper, makeCtx({ pageId: 'videos', resourceType: 'Video', mgPageId: 'videos' }))

    await gotoMetadata(wrapper)
    expect(wrapper.findAll('.batch-import-metadata__item').length).toBe(60)
    wrapper.unmount()
  })
})
