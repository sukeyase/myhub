/**
 * ============================================================================
 * BatchImportDialog 组件集成测试（Phase 7 最终版）
 * ============================================================================
 *
 * 使用 @vue/test-utils + vue-i18n 测试插件挂载组件。
 * 覆盖：
 * - 状态重置（打开时清空所有状态）
 * - 确认时传递正确选中项和标签
 * - 分组渲染不抛错
 * - 错误码本地化（不直接展示原始异常文本）
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import BatchImportDialog from '../components/BatchImportDialog.vue'

// ============================================================================
// i18n 测试插件
// ============================================================================

const messages = {
  'zh-CN': {
    selectAll: '全选',
    common: {
      close: '关闭',
      cancel: '取消',
        selectAll: '全选',
      batchImport: {
        title: '批量导入本地资源',
        rootFolder: '根目录',
        foundCount: '已发现 {count} 个候选',
        selectedCount: '已选择 {count} 个',
        commonTags: '公共标签',
        commonTagsPlaceholder: '输入标签后按回车添加',
        searchPlaceholder: '搜索候选项...',
        candidatePagination: '候选项分页',
        previousCandidatePage: '上一页',
        nextCandidatePage: '下一页',
        candidatePageRange: '{start}–{end} / {total} 项',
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
        stepCategory: '选择分类',
        stepSource: '选择来源',
        stepScan: '扫描与冲突',
        stepMetadata: '元数据与标签',
        stepConfirm: '确认导入',
        stepStatusCompleted: '已完成',
        stepStatusActive: '进行中',
        stepStatusPending: '待处理',
        workflowProgress: '导入步骤',
        openingTarget: '正在准备所选分类',
        sourceCandidates: '来源与候选',
        conflictsGrouping: '冲突与分组建议',
        importSummary: '导入摘要',
        labelSelected: '已选择',
        labelImportable: '可导入',
        targetCategory: '目标分类',
        groupDraft: '分组草案',
        groupDraftGroups: '{count} 个组',
        groupDraftMembers: '{count} 个成员',
        groupConfirmSummary: '用户确认的分组：{groups} 组，成员 {members} 个',
      },
    },
  },
}

const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  messages,
})

// ============================================================================
// Helpers
// ============================================================================

function makeCandidate(overrides: any = {}) {
  return {
    absolutePath: 'C:\\test\\game.exe',
    relativePath: 'game.exe',
    kind: 'file',
    name: 'game.exe',
    extension: '.exe',
    suggestedResourceType: 'game',
    ...overrides,
  }
}

function mountDialog(overrides: any = {}) {
  return mount(BatchImportDialog, {
    global: { plugins: [i18n] },
    props: {
      visible: false,
      candidates: [],
      rootPath: '',
      loading: false,
      showSummary: false,
      summary: null,
      ...overrides,
    },
  })
}

// ============================================================================
// Tests
// ============================================================================

describe('BatchImportDialog component', () => {
  it('visible=false 时不渲染 overlay', () => {
    const wrapper = mountDialog({ visible: false })
    expect(wrapper.find('.batch-import-overlay').exists()).toBe(false)
  })

  it('visible=true 时渲染标题', () => {
    const candidates = [makeCandidate()]
    const wrapper = mountDialog({ visible: true, candidates })
    expect(wrapper.text()).toContain('批量导入本地资源')
  })

  it('visible 从 false→true 时默认全选', async () => {
    const candidates = [makeCandidate({ absolutePath: 'C:\\a.exe' }), makeCandidate({ absolutePath: 'C:\\b.exe' })]
    const wrapper = mountDialog({ visible: false, candidates })

    // 打开
    await wrapper.setProps({ visible: true })
    await wrapper.vm.$nextTick()

    // 全选框应为 checked
    const selectAllCheckbox = wrapper.find('.batch-import__select-all input[type="checkbox"]')
    expect((selectAllCheckbox.element as HTMLInputElement).checked).toBe(true)
  })

  it('visible 从 false→true 时清空搜索文本', async () => {
    const wrapper = mountDialog({ visible: false, candidates: [makeCandidate()] })
    await wrapper.setProps({ visible: true })
    await wrapper.vm.$nextTick()

    const searchInput = wrapper.find('.batch-import__search-input')
    expect((searchInput.element as HTMLInputElement).value).toBe('')
  })

  it('visible 从 false→true 时清空公共标签', async () => {
    const wrapper = mountDialog({ visible: false, candidates: [makeCandidate()] })
    await wrapper.setProps({ visible: true })
    await wrapper.vm.$nextTick()

    // 进入元数据步骤：公共标签编辑器不应残留任何芯片
    await wrapper.find('.batch-import__button--confirm').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.batch-import__tag-chip').exists()).toBe(false)
  })

  it('visible 从 false→true 时关闭分组模式', async () => {
    const wrapper = mountDialog({ visible: false, candidates: [makeCandidate()] })
    await wrapper.setProps({ visible: true })
    await wrapper.vm.$nextTick()

    const groupCheckbox = wrapper.find('.batch-import__group-toggle input[type="checkbox"]')
    expect((groupCheckbox.element as HTMLInputElement).checked).toBe(false)
  })

  it('visible false 时不触发 confirm（无按钮、无 emit）', () => {
    const wrapper = mountDialog({ visible: false, candidates: [makeCandidate()] })

    // Dialog not visible → confirm button not rendered
    expect(wrapper.find('.batch-import__button--confirm').exists()).toBe(false)

    // No confirm emitted
    expect(wrapper.emitted('confirm')).toBeFalsy()
  })

  it('确认时传递选中项和公共标签', async () => {
    const candidates = [makeCandidate({ absolutePath: 'C:\\a.exe' }), makeCandidate({ absolutePath: 'C:\\b.exe' })]
    const wrapper = mountDialog({ visible: true, candidates })

    // 导航到元数据步骤并添加标签
    await wrapper.find('.batch-import__button--confirm').trigger('click')
    await wrapper.vm.$nextTick()
    const tagInput = wrapper.find('.batch-import__tag-input')
    await tagInput.setValue('rpg')
    await tagInput.trigger('keydown.enter')
    await wrapper.vm.$nextTick()

    // 导航到最终确认并确认
    await wrapper.find('.batch-import__button--confirm').trigger('click')
    await wrapper.vm.$nextTick()
    await wrapper.find('.batch-import__button--confirm').trigger('click')

    const emitted = wrapper.emitted('confirm')
    expect(emitted).toBeTruthy()
    expect(emitted![0][0]).toHaveLength(2) // 两个候选项
    expect(emitted![0][1]).toEqual(['rpg']) // 标签
  })

  it('没有选中项时主按钮 disabled 且点击不 emit', async () => {
    const candidates = [makeCandidate({ absolutePath: 'C:\\only.exe' })]
    const wrapper = mountDialog({ visible: true, candidates })

    // Default: all selected. Click "select all" checkbox to deselect all.
    const selectAllCheckbox = wrapper.find('.batch-import__select-all input[type="checkbox"]')
    expect((selectAllCheckbox.element as HTMLInputElement).checked).toBe(true)

    // Toggle to deselect all
    await selectAllCheckbox.trigger('change')
    await wrapper.vm.$nextTick()

    // Now nothing selected → the step-forward (primary) button should be disabled
    const primaryBtn = wrapper.find('.batch-import__button--confirm')
    expect(primaryBtn.attributes('disabled')).toBeDefined()

    // Click disabled button should not emit confirm
    await primaryBtn.trigger('click')
    expect(wrapper.emitted('confirm')).toBeFalsy()
  })

  it('分组模式渲染不抛错', async () => {
    const candidates = [
      makeCandidate({ absolutePath: 'C:\\Games\\a.exe', relativePath: 'Games\\a.exe', name: 'a.exe' }),
      makeCandidate({ absolutePath: 'C:\\Games\\b.exe', relativePath: 'Games\\b.exe', name: 'b.exe' }),
      makeCandidate({ absolutePath: 'C:\\root.exe', relativePath: 'root.exe', name: 'root.exe' }),
    ]
    const wrapper = mountDialog({ visible: true, candidates })

    // The group toggle should be visible
    expect(wrapper.find('.batch-import__group-toggle').exists()).toBe(true)

    // groupedCandidates computed access — should not throw
    const spy = (wrapper.vm as any)._enableGroupByFolder
    if (spy) { spy(); await wrapper.vm.$nextTick() }
    expect(wrapper.find('.batch-import__file-list').exists()).toBe(true)
  })

  it('搜索过滤候选项', async () => {
    const candidates = [
      makeCandidate({ absolutePath: 'C:\\a.exe', name: 'alpha.exe' }),
      makeCandidate({ absolutePath: 'C:\\b.exe', name: 'beta.exe' }),
    ]
    const wrapper = mountDialog({ visible: true, candidates })

    const searchInput = wrapper.find('.batch-import__search-input')
    await searchInput.setValue('alpha')
    await wrapper.vm.$nextTick()

    // 只显示 alpha
    const items = wrapper.findAll('.batch-import__filename')
    expect(items).toHaveLength(1)
    expect(items[0].text()).toBe('alpha.exe')
  })

  it('limits grouped candidates to one page while keeping selection across pages and filters', async () => {
    const candidates = Array.from({ length: 52 }, (_, index) => {
      const name = `game-${index + 1}.exe`
      const folder = index < 30 ? 'A' : 'B'
      return makeCandidate({ name, absolutePath: `C:\\owned\\${folder}\\${name}`, relativePath: `${folder}/${name}` })
    })
    const wrapper = mountDialog({ visible: true, candidates })
    const rows = () => wrapper.findAll('.batch-import__file-item')
    const pages = () => wrapper.get('nav[aria-label="候选项分页"]')
    const search = wrapper.get('.batch-import__search-input')
    const toggleRow = (index: number) => rows()[index].get('input').trigger('change')
    const checked = (index: number) => (rows()[index].get('input').element as HTMLInputElement).checked
    try {
      await wrapper.get('.batch-import__group-toggle input').setValue(true)
      expect(rows()).toHaveLength(24)
      expect(pages().text()).toContain('1–24 / 52')
      expect(wrapper.get('.batch-import__group-count').text()).toBe('30')
      await toggleRow(0)
      await pages().findAll('button')[1].trigger('click')
      expect(rows()).toHaveLength(24)
      expect(pages().text()).toContain('25–48 / 52')
      expect(wrapper.findAll('.batch-import__group-count').map(item => item.text())).toEqual(['30', '22'])
      expect(checked(0)).toBe(true)
      await toggleRow(0)
      await pages().findAll('button')[1].trigger('click')
      expect(rows()).toHaveLength(4)
      expect(pages().findAll('button')[1].attributes('aria-disabled')).toBe('true')
      await search.setValue('game-25.exe')
      expect(rows()).toHaveLength(1)
      expect(checked(0)).toBe(false)
      await search.setValue('game-1.exe')
      expect(rows()).toHaveLength(1)
      expect(checked(0)).toBe(false)
      await search.setValue('')
      expect(pages().text()).toContain('1–24 / 52')
      await wrapper.get('.batch-import__group-toggle input').setValue(false)
      await pages().findAll('button')[1].trigger('click')
      await pages().findAll('button')[1].trigger('click')
      await wrapper.setProps({ candidates: candidates.slice(0, 30) })
      expect(rows()).toHaveLength(6)
      expect(pages().text()).toContain('25–30 / 30')
      expect(checked(0)).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('错误码 localize（不直接展示原始异常文本）', async () => {
    const summary = {
      total: 1,
      succeeded: 0,
      duplicate: 0,
      skipped: 0,
      failed: 1,
      items: [
        { absolutePath: 'C:\\fail.exe', status: 'failed' as const, reason: 'createResourceFailed: internal error details' },
      ],
    }
    const wrapper = mountDialog({ visible: true, showSummary: true, summary, candidates: [] })

    // 失败详情应显示本地化文案而非原始异常
    const failedText = wrapper.text()
    expect(failedText).not.toContain('internal error details')
    expect(failedText).toContain('资源创建失败')
  })

  it('关闭再打开不继承上次公共标签', async () => {
    const candidates = [makeCandidate()]
    const wrapper = mountDialog({ visible: true, candidates })

    // 进入元数据步骤并添加标签
    await wrapper.find('.batch-import__button--confirm').trigger('click')
    await wrapper.vm.$nextTick()
    const tagInput = wrapper.find('.batch-import__tag-input')
    await tagInput.setValue('test-tag')
    await tagInput.trigger('keydown.enter')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.batch-import__tag-chip').exists()).toBe(true)

    // 关闭
    await wrapper.setProps({ visible: false })
    await wrapper.vm.$nextTick()

    // 重新打开并进入元数据：标签应已清除
    await wrapper.setProps({ visible: true })
    await wrapper.vm.$nextTick()
    await wrapper.find('.batch-import__button--confirm').trigger('click')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('.batch-import__tag-chip').exists()).toBe(false)
  })
})
