/**
 * Round 23D 阶段三·第三个内部步骤｜资源组主视图投影与成员选择接入 定向测试。
 *
 * 契约门禁：
 * - 本文件与 ResourceLibraryGroupSection.vue 均零类型逃逸（AsExpression / TypeAssertionExpression /
 *   NonNullExpression = 0），事件载荷为真实资源实例，绝不构造假 BaseResources。
 * - Part A：真实挂载 ResourceLibraryGroupSection，验证复用 ResourcePackageCardShell、展开/收起、
 *   成员水合与失败占位、事件次数、加载/错误/空态、load-more。
 * - Part B：真实挂载 GenericResourceView，验证唯一 useMediaGroups 与订阅、group 点击打开原
 *   MediaGroupDetailPanel、各对话框仍由 GRV 持有、expectedVersion 与 VERSION_CONFLICT 保持。
 * - Part C：静态门禁（组件源码零 useMediaGroups/listener/类型逃逸；GRV 仍唯一 useMediaGroups + 单订阅）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'

import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { setLanguage, getCurrentLanguage } from '../locales'

import ResourceLibraryGroupSection from '../components/resource-library/ResourceLibraryGroupSection.vue'
import type { MediaGroupData } from '../types/MediaGroup'

type ResourceLibraryGroupSectionProps = InstanceType<typeof ResourceLibraryGroupSection>['$props']

// ---------------------------------------------------------------------------
// 顶层 mock + 配置（必须在 GRV import 之前声明；Vitest 会提升 vi.mock）
// ---------------------------------------------------------------------------
const VIDEOS_PAGE_CONFIG = {
  id: 'videos', name: '视频', icon: '', settingsKey: 'videos', defaultPageSize: 24,
  resourceTypes: ['Video'], type: 'Video',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称 ↑', field: 'name', order: 'asc' }],
  emptyStateConfig: { icon: '', title: '暂无视频', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加视频', editTitle: '编辑视频', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加视频' },
}

vi.mock('../configs/pages/PageConfigLoader', () => {
  const mockSingleton = {
    getPageConfig: vi.fn((id: string) => (id === 'videos' ? VIDEOS_PAGE_CONFIG : undefined)),
    getToolbarConfig: vi.fn(() => ({ items: [], addButtonText: '添加视频' })),
  }
  return { pageConfigLoader: mockSingleton, default: mockSingleton, getPageConfigById: vi.fn() }
})

vi.mock('../utils/NotificationService.ts', () => ({ default: { toast: vi.fn(), native: vi.fn() } }))

import GenericResourceView from '../components/MyhubResourceView.vue'
import NotificationService from '../utils/NotificationService'

const originalLanguage = getCurrentLanguage()

// ---------- runtime guards（零类型断言；与项目既有测试一致） ----------
function isRecordValue(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}
function readString(obj: unknown, key: string): string {
  if (!isRecordValue(obj)) return ''
  const v = obj[key]
  if (!isRecordValue(v)) return typeof v === 'string' ? v : ''
  const inner = v['value']
  return typeof inner === 'string' ? inner : ''
}
function firstEmittedArg(w: { emitted: (name: string) => unknown[][] | undefined }, name: string): unknown {
  const ev = w.emitted(name)
  if (ev === undefined || ev.length === 0) return undefined
  return ev[0][0]
}
function click(el: HTMLElement | Element): void {
  el.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }))
}

function makeResource(id: string, type: string, name: string, extra?: Record<string, unknown>): Record<string, unknown> {
  const r: Record<string, unknown> = { id: { value: id }, resourceType: { value: type }, name: { value: name } }
  if (extra) Object.assign(r, extra)
  return r
}

function makeGroup(overrides: Record<string, unknown>): MediaGroupData {
  const base: MediaGroupData = {
    id: 'g1', pageId: 'videos', canonicalGroupKey: 'canonical-1', displayName: '测试资源包',
    version: 1, hasMain: true,
    members: [
      { id: 'm1', groupId: 'g1', resourceType: 'video', resourceId: 'v1', role: 'main', sortOrder: 0, addedAt: '2026', updatedAt: '2026' },
      { id: 'm2', groupId: 'g1', resourceType: 'video', resourceId: 'v2', role: 'alternateVideo', sortOrder: 1, addedAt: '2026', updatedAt: '2026' },
    ],
    createdAt: '2026', updatedAt: '2026',
  }
  return Object.assign(base, overrides)
}

const I18N_MSGS = {
  'zh-CN': {
    home: { contextGroupMemberUnavailable: '该成员暂时无法查看' },
    common: {
      mediaGroups: {
        noCandidates: '暂无候选资源', memberCount: '{count} 个成员', mainMissing: '缺少主资源',
        mainMissingHint: '缺少主资源提示', loadMore: '加载更多', openDetail: '打开详情',
        modeGroups: '媒体组', scanning: '扫描中...', mainResource: '主资源', cover: '封面',
        gallery: '图库', alternateVideo: '备选视频', subtitle: '字幕', audioTrack: '音轨',
        attachment: '附件',
      },
    },
  },
}
const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: I18N_MSGS })

const AppIconStub = { template: '<span class="app-icon-stub" />', props: ['name', 'decorative', 'size'] }

function mountSection(props: ResourceLibraryGroupSectionProps): VueWrapper {
  return mount(ResourceLibraryGroupSection, {
    props,
    global: { plugins: [i18n], stubs: { AppIcon: AppIconStub } },
  })
}

const layoutPreferenceKey = 'myhub.resource-view-mode.videos'
let previousLayoutPreference: string | null

beforeEach(() => {
  previousLayoutPreference = localStorage.getItem(layoutPreferenceKey)
  localStorage.setItem(layoutPreferenceKey, 'grid')
})
afterEach(() => {
  if (previousLayoutPreference === null) localStorage.removeItem(layoutPreferenceKey)
  else localStorage.setItem(layoutPreferenceKey, previousLayoutPreference)
})

beforeEach(() => { setLanguage('zh-CN') })
afterEach(() => { setLanguage(originalLanguage); vi.restoreAllMocks() })

// ============================================================================
// Part A｜ResourceLibraryGroupSection 组件级（真实 mount / DOM / 事件）
// ============================================================================
describe('Part A｜ResourceLibraryGroupSection 表现层投影', () => {
  it('A01 每个媒体组渲染为 ResourcePackageCardShell（复用卡片壳，不复制模板）', () => {
    const w = mountSection({
      groups: [makeGroup({}), makeGroup({ id: 'g2', canonicalGroupKey: 'canonical-2' })],
      ungrouped: [],
      resources: [makeResource('v1', 'video', 'v1name'), makeResource('v2', 'video', 'v2name')],
    })
    expect(w.findAll('[data-testid="rlg-group"]').length).toBe(2)
    expect(w.findAllComponents({ name: 'ResourcePackageCardShell' }).length).toBe(2)
    const src = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryGroupSection.vue'), 'utf8')
    expect(src).toContain('ResourcePackageCardShell')
    expect(src).not.toContain('<fun-card')
    w.unmount()
  })

  it('A02 groups 正常渲染（标题/成员数/角色摘要）', () => {
    const w = mountSection({
      groups: [makeGroup({})],
      ungrouped: [],
      resources: [makeResource('v1', 'video', 'v1name'), makeResource('v2', 'video', 'v2name')],
    })
    expect(w.find('[data-testid="rlg-group-title"]').text()).toBe('测试资源包')
    expect(w.find('[data-testid="rlg-group-member-count"]').text()).toContain('2')
    const roles = w.findAll('[data-testid="rlg-group-roles"] .rlg-group__role-tag')
    expect(roles.length).toBeGreaterThanOrEqual(2)
    w.unmount()
  })

  it('A02b projected image cover uses the hydrated member path and storage binding in the shared cover resolver', () => {
    const group = makeGroup({})
    group.members = [
      { id: 'cover-image', groupId: 'g1', resourceType: 'singleImage', resourceId: 'image-1', role: 'cover', sortOrder: 0, addedAt: '2026', updatedAt: '2026' },
      { id: 'main-video', groupId: 'g1', resourceType: 'video', resourceId: 'video-1', role: 'main', sortOrder: 1, addedAt: '2026', updatedAt: '2026' },
    ]
    const coverResource = makeResource('image-1', 'singleImage', 'Actual image cover', {
      resourcePath: { value: 'E:\\art\\cover.jpg' },
      storageBinding: { stableId: 'volume-art', entryKind: 'file' },
    })
    const w = mountSection({
      groups: [group], ungrouped: [],
      resources: [coverResource, makeResource('video-1', 'video', 'Main video')],
    })
    const cover = w.findComponent({ name: 'MediaCardCover' })
    expect(cover.exists()).toBe(true)
    expect(cover.props('resourcePath')).toBe('E:\\art\\cover.jpg')
    expect(cover.props('resourceType')).toBe('singleImage')
    expect(cover.props('storageBinding')).toEqual({ stableId: 'volume-art', entryKind: 'file' })
    expect(cover.props('autoPreviewEnabled')).toBe(true)
    w.unmount()
  })

  it('A03 displayName 和主资源名称为空时使用中性本地化标题', () => {
    const w = mountSection({ groups: [makeGroup({ displayName: '' })], ungrouped: [], resources: [] })
    expect(w.find('[data-testid="rlg-group-title"]').text()).toBe('媒体组')
    w.unmount()
  })

  it('A04 hasMain=false 显示诚实缺失提示', () => {
    const w = mountSection({ groups: [makeGroup({ hasMain: false })], ungrouped: [], resources: [] })
    expect(w.find('[data-testid="rlg-group-main-missing"]').exists()).toBe(true)
    expect(w.find('[data-testid="rlg-group-main-missing"]').text()).toContain('缺少主资源')
    w.unmount()
  })

  it('A05 成员数量与角色摘要均来自真实 members', () => {
    const g = makeGroup({})
    g.members = [
      { id: 'm1', groupId: 'g1', resourceType: 'video', resourceId: 'v1', role: 'main', sortOrder: 0, addedAt: '2026', updatedAt: '2026' },
      { id: 'm2', groupId: 'g1', resourceType: 'video', resourceId: 'v2', role: 'cover', sortOrder: 1, addedAt: '2026', updatedAt: '2026' },
    ]
    const w = mountSection({ groups: [g], ungrouped: [], resources: [] })
    expect(w.find('[data-testid="rlg-group-member-count"]').text()).toContain('2')
    const roleTexts = w.findAll('[data-testid="rlg-group-roles"] .rlg-group__role-tag').map((e) => e.text())
    expect(roleTexts).toContain('主资源')
    expect(roleTexts).toContain('封面')
    w.unmount()
  })

  it('A06 点击 toggle 展开一次；Enter/Space 也可展开', async () => {
    const w = mountSection({ groups: [makeGroup({})], ungrouped: [], resources: [makeResource('v1', 'video', 'v1name'), makeResource('v2', 'video', 'v2name')] })
    expect(w.findAll('[data-testid="rlg-group-member"]').length).toBe(0)
    const toggle = w.find('.resource-package-card__toggle')
    await toggle.trigger('click')
    expect(w.findAll('[data-testid="rlg-group-member"]').length).toBe(2)
    await toggle.trigger('click')
    expect(w.findAll('[data-testid="rlg-group-member"]').length).toBe(0)
    await toggle.trigger('keydown.enter')
    expect(w.findAll('[data-testid="rlg-group-member"]').length).toBe(2)
    await toggle.trigger('click')
    await toggle.trigger('keydown.space')
    expect(w.findAll('[data-testid="rlg-group-member"]').length).toBe(2)
    w.unmount()
  })

  it('A07 展开后成员顺序稳定（按 group.members 数组顺序）', async () => {
    const g = makeGroup({})
    g.members = [
      { id: 'm1', groupId: 'g1', resourceType: 'video', resourceId: 'v1', role: 'main', sortOrder: 0, addedAt: '2026', updatedAt: '2026' },
      { id: 'm2', groupId: 'g1', resourceType: 'video', resourceId: 'v2', role: 'main', sortOrder: 1, addedAt: '2026', updatedAt: '2026' },
    ]
    const w = mountSection({ groups: [g], ungrouped: [], resources: [makeResource('v1', 'video', 'First'), makeResource('v2', 'video', 'Second')] })
    await w.find('.resource-package-card__toggle').trigger('click')
    const names = w.findAll('[data-testid="rlg-group-member"] .rlg-group__member-name').map((e) => e.text())
    expect(names).toEqual(['First', 'Second'])
    w.unmount()
  })

  it('A08 成功水合成员点击只 emit 一次真实资源实例', async () => {
    const resources = [makeResource('v1', 'video', 'v1name'), makeResource('v2', 'video', 'v2name')]
    const w = mountSection({ groups: [makeGroup({})], ungrouped: [], resources })
    await w.find('.resource-package-card__toggle').trigger('click')
    const members = w.findAll('[data-testid="rlg-group-member"]')
    await members[1].trigger('click')
    expect(w.emitted('member-select')).toHaveLength(1)
    expect(firstEmittedArg(w, 'member-select')).toEqual(resources[1])
    w.unmount()
  })

  it('A09 水合失败成员显示占位且不可点击（disabled）', async () => {
    const w = mountSection({ groups: [makeGroup({})], ungrouped: [], resources: [makeResource('v1', 'video', 'v1name')] })
    await w.find('.resource-package-card__toggle').trigger('click')
    const members = w.findAll('[data-testid="rlg-group-member"]')
    expect(members.length).toBe(2)
    expect(members[0].attributes('disabled')).toBeUndefined()
    expect(members[1].attributes('disabled')).toBeDefined()
    await members[1].trigger('click')
    expect(w.emitted('member-select')).toBeUndefined()
    w.unmount()
  })

  it('A10 重复规范身份（resourceType::resourceId）不重复渲染', async () => {
    const g = makeGroup({})
    g.members = [
      { id: 'm1', groupId: 'g1', resourceType: 'video', resourceId: 'v1', role: 'main', sortOrder: 0, addedAt: '2026', updatedAt: '2026' },
      { id: 'm2', groupId: 'g1', resourceType: 'movie', resourceId: 'v1', role: 'cover', sortOrder: 1, addedAt: '2026', updatedAt: '2026' },
    ]
    const w = mountSection({ groups: [g], ungrouped: [], resources: [makeResource('v1', 'video', 'v1name')] })
    await w.find('.resource-package-card__toggle').trigger('click')
    expect(w.findAll('[data-testid="rlg-group-member"]').length).toBe(1)
    w.unmount()
  })

  it('A11 contextmenu 只 emit 一次正确 event/group，不额外触发 select-group', async () => {
    const g = makeGroup({ id: 'g9', displayName: 'ctx-group' })
    const w = mountSection({ groups: [g], ungrouped: [], resources: [] })
    await w.find('[data-testid="rlg-group"]').trigger('contextmenu')
    const ev = w.emitted('group-contextmenu') ?? []
    expect(ev).toHaveLength(1)
    const evArg = ev[0][0]
    const grpArg = ev[0][1]
    expect(evArg).toBeInstanceOf(MouseEvent)
    if (isRecordValue(grpArg)) expect(readString(grpArg, 'id')).toBe('g9')
    expect(w.emitted('select-group')).toBeUndefined()
    w.unmount()
  })

  it('A12 未分组真实资源点击 emit 一次 ungrouped-select 携带真实实例', () => {
    const resources = [makeResource('u1', 'singleImage', 'Ungrouped A')]
    const w = mountSection({ groups: [makeGroup({})], ungrouped: [{ resourceType: 'singleImage', resourceId: 'u1' }], resources })
    const item = w.find('[data-testid="rlg-ungrouped-item"]')
    expect(item.exists()).toBe(true)
    click(item.element)
    expect(w.emitted('ungrouped-select')).toHaveLength(1)
    expect(firstEmittedArg(w, 'ungrouped-select')).toEqual(resources[0])
    w.unmount()
  })

  it('A13 ungrouped loading 显示（且无未分组项）', () => {
    const w = mountSection({ groups: [makeGroup({})], ungrouped: [], resources: [], ungroupedLoading: true })
    expect(w.find('[data-testid="rlg-ungrouped-loading"]').exists()).toBe(true)
    w.unmount()
  })

  it('A14 loadError 诚实展示错误', () => {
    const w = mountSection({ groups: [], ungrouped: [], resources: [], loadError: '数据库忙' })
    expect(w.find('[data-testid="rlg-error"]').exists()).toBe(true)
    expect(w.find('[data-testid="rlg-error"]').text()).toContain('数据库忙')
    w.unmount()
  })

  it('A15 groups 与 ungrouped 都为空 → 诚实空态', () => {
    const w = mountSection({ groups: [], ungrouped: [], resources: [] })
    expect(w.find('[data-testid="rlg-empty"]').exists()).toBe(true)
    w.unmount()
  })

  it('A16 hasMore 时显示加载更多', () => {
    const w = mountSection({ groups: [makeGroup({})], ungrouped: [{ resourceType: 'video', resourceId: 'u1' }], resources: [makeResource('u1', 'video', 'u1name')], ungroupedHasMore: true })
    expect(w.find('[data-testid="rlg-load-more"]').exists()).toBe(true)
    w.unmount()
  })

  it('A17 ungroupedLoading 时加载更多不可重复触发（disabled）', () => {
    const w = mountSection({ groups: [makeGroup({})], ungrouped: [{ resourceType: 'video', resourceId: 'u1' }], resources: [makeResource('u1', 'video', 'u1name')], ungroupedHasMore: true, ungroupedLoading: true })
    const el = w.find('[data-testid="rlg-load-more"]')
    expect(el.attributes('disabled')).toBeDefined()
    click(el.element)
    expect(w.emitted('load-more')).toBeUndefined()
    w.unmount()
  })

  it('A18 load-more 点击 emit 一次 load-more', () => {
    const w = mountSection({ groups: [makeGroup({})], ungrouped: [{ resourceType: 'video', resourceId: 'u1' }], resources: [makeResource('u1', 'video', 'u1name')], ungroupedHasMore: true })
    click(w.find('[data-testid="rlg-load-more"]').element)
    expect(w.emitted('load-more')).toHaveLength(1)
    w.unmount()
  })

  it('A19 组件源码零 listener/零 useMediaGroups/零安全动作与可用性（静态门禁）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryGroupSection.vue'), 'utf8')
    expect(src).not.toContain('useMediaGroups(')
    expect(src).not.toContain('addEventListener')
    expect(src).not.toContain('onMediaGroupsChanged')
    expect(src).not.toContain('useResourceLibraryActions')
    expect(src).not.toContain('useResourceAvailabilityProbe')
    expect(src).not.toContain('AvailabilityHint')
  })

  it('A20 组件脚本块零类型逃逸（静态字符串门禁）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryGroupSection.vue'), 'utf8')
    const script = (src.split('<script setup lang="ts">')[1] || '').split('</script>')[0]
    expect(script).not.toContain('as any')
    expect(script).not.toContain('as unknown as')
    expect(script).not.toContain('@ts-ignore')
    expect(script).not.toContain('@ts-nocheck')
    expect(script).not.toContain(' as never')
  })

  it('A21 非法成员引用即使同 id 同非法类型也要 fail-closed（disabled + 零 member-select）', async () => {
    const illegalType = 'bogusType'
    const g = makeGroup({})
    g.members = [
      { id: 'm1', groupId: 'g1', resourceType: illegalType, resourceId: 'x1', role: 'main', sortOrder: 0, addedAt: '2026', updatedAt: '2026' },
    ]
    const w = mountSection({ groups: [g], ungrouped: [], resources: [makeResource('x1', illegalType, 'bogus')] })
    await w.find('.resource-package-card__toggle').trigger('click')
    const member = w.find('[data-testid="rlg-group-member"]')
    expect(member.exists()).toBe(true)
    expect(member.attributes('disabled')).toBeDefined()
    click(member.element)
    expect(w.emitted('member-select')).toBeUndefined()
    w.unmount()
  })

  it('A22 非法未分组引用即使同 id 同非法类型也要 fail-closed（disabled + 零 ungrouped-select）', () => {
    const illegalType = 'bogusType'
    const w = mountSection({ groups: [], ungrouped: [{ resourceType: illegalType, resourceId: 'u9' }], resources: [makeResource('u9', illegalType, 'bogus')] })
    const item = w.find('[data-testid="rlg-ungrouped-item"]')
    expect(item.exists()).toBe(true)
    expect(item.attributes('disabled')).toBeDefined()
    click(item.element)
    expect(w.emitted('ungrouped-select')).toBeUndefined()
    w.unmount()
  })

  it('A23 水合失败成员 title/aria 使用 contextGroupMemberUnavailable，不含 mainMissing', async () => {
    const w = mountSection({ groups: [makeGroup({})], ungrouped: [], resources: [makeResource('v1', 'video', 'v1name')] })
    await w.find('.resource-package-card__toggle').trigger('click')
    const failed = w.findAll('[data-testid="rlg-group-member"]')[1]
    expect(failed.exists()).toBe(true)
    expect(failed.attributes('disabled')).toBeDefined()
    const title = failed.attributes('title')
    const aria = failed.attributes('aria-label')
    expect(title).toContain('该成员暂时无法查看')
    expect(aria).toContain('该成员暂时无法查看')
    expect(title).not.toContain('缺少主资源')
    expect(aria).not.toContain('缺少主资源')
    w.unmount()
  })

  it('A24 水合失败未分组 title/aria 使用 contextGroupMemberUnavailable，不含 mainMissing', () => {
    const w = mountSection({ groups: [], ungrouped: [{ resourceType: 'video', resourceId: 'u1' }], resources: [makeResource('otherId', 'video', 'other')] })
    const item = w.find('[data-testid="rlg-ungrouped-item"]')
    expect(item.exists()).toBe(true)
    expect(item.attributes('disabled')).toBeDefined()
    const title = item.attributes('title')
    const aria = item.attributes('aria-label')
    expect(title).toContain('该成员暂时无法查看')
    expect(aria).toContain('该成员暂时无法查看')
    expect(title).not.toContain('缺少主资源')
    expect(aria).not.toContain('缺少主资源')
    w.unmount()
  })

  it('A25 hasMain=true 组即使有成员水合失败也不显示 mainMissing 徽标', async () => {
    const w = mountSection({ groups: [makeGroup({ hasMain: true })], ungrouped: [], resources: [makeResource('v1', 'video', 'v1name')] })
    expect(w.find('[data-testid="rlg-group-main-missing"]').exists()).toBe(false)
    await w.find('.resource-package-card__toggle').trigger('click')
    const failed = w.findAll('[data-testid="rlg-group-member"]')[1]
    expect(failed.attributes('title')).toContain('该成员暂时无法查看')
    expect(failed.attributes('title')).not.toContain('缺少主资源')
    expect(failed.attributes('aria-label')).toContain('该成员暂时无法查看')
    w.unmount()
  })
})

// ============================================================================
// Part B｜GenericResourceView 集成（真实 mount）
// ============================================================================
interface GrvVm {
  viewMode: string
  mg: { groups: { value: unknown[] }; ungrouped: { value: unknown[] } }
  selectedGroup: MediaGroupData | null
  showGroupDetailPanel: boolean
  showGroupCreateDialog: boolean
  showGroupSplitDialog: boolean
  showGroupAddMemberPicker: boolean
  showGroupChangeMainPicker: boolean
  groupMutating: boolean
  changeMainSelected: string
  toggleViewMode: () => void
  toggleGridList: () => void
  handleGroupChangeMainConfirm: () => Promise<void> | void
  handleGroupMergeConfirm: (payload: { sourceGroupIds: string[]; expectedVersions: Record<string, number> }) => Promise<void> | void
  handleGroupSplitConfirm: (payload: { memberIds: string[]; newMainMemberId: string; expectedVersion: number }) => Promise<void> | void
  handleGroupChangeMain: () => Promise<void> | void
}
function isGrvVm(value: unknown): value is GrvVm {
  if (!isRecordValue(value)) return false
  return 'viewMode' in value && 'mg' in value && 'toggleViewMode' in value
}

const GRV_STUBS: Record<string, unknown> = {
  BaseView: { template: '<div class="base-view-stub"><slot /></div>', props: ['items', 'filteredItems', 'folders', 'emptyStateConfig', 'toolbarConfig', 'contextMenuItems', 'paginationConfig', 'sortBy', 'searchQuery', 'scale', 'showLayoutControl', 'isMultiSelectMode', 'hasVisibleContent'], emits: ['update:scale', 'empty-state-action', 'add-item', 'add-folder', 'button-click', 'sort-changed', 'search-query-changed', 'sort-by-changed', 'context-menu-click', 'page-change', 'toggle-multi-select'] },
  AdaptiveWorkspaceShell: { template: '<div class="stub-shell"><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>', props: ['leftOpen', 'rightOpen'] },
  AppPageHeader: { template: '<div class="stub-header" />' },
  LibraryPageFrame: { template: '<div class="stub-frame"><slot name="categories" /><slot /></div>' },
  FilterSidebar: { template: '<div class="stub-filter" />' },
  AppIcon: AppIconStub,
  MediaCard: { template: '<div class="media-card-stub" />', props: ['item', 'type', 'isElectronEnvironment', 'fileExists', 'scale', 'isRunning', 'isMultiSelectMode', 'isSelected', 'tagsClickable'], emits: ['click', 'contextmenu', 'action', 'toggle-select', 'tag-click'] },
  MediaGroupDetailPanel: { template: '<div v-if="visible" class="mg-detail-stub" />', props: ['visible', 'group'], emits: ['close', 'change-main', 'add-member', 'remove-member', 'dissolve'] },
  ExpandableResourceFolderCard: { template: '<div />', props: ['folder', 'childCount', 'scale', 'isExpanded'] },
  FolderTreeChildren: { template: '<div />', props: ['pageId', 'parentFolderId', 'expandedIds', 'nodeStates', 'childrenCache'] },
  DetailPanel: { template: '<div />' },
  ResourcesEditDialog: { template: '<div />' },
  ResourceFolderEditDialog: { template: '<div />' },
  BatchImportDialog: { template: '<div />' },
  BookmarkImportDialog: { template: '<div />' },
  BatchAddTagDialog: { template: '<div />' },
  BatchDeleteTagDialog: { template: '<div />' },
  BatchDeleteConfirmDialog: { template: '<div />' },
  PathUpdateDialog: { template: '<div />' },
  ScraperUpdateDialog: { template: '<div />' },
  AlbumPagesGrid: { template: '<div />' },
  ComicViewer: { template: '<div />' },
  PdfReader: { template: '<div />' },
  TextReader: { template: '<div />' },
  EbookReader: { template: '<div />' },
  ContentView: { template: '<div />' },
  FolderVideosGrid: { template: '<div />' },
  FolderPickerDialog: { template: '<div />' },
  FolderDeleteConfirmDialog: { template: '<div />' },
  FolderBreadcrumb: { template: '<div />' },
  ResourceFolderCard: { template: '<div />' },
  CategoryPickerDialog: { template: '<div />' },
  GroupCreateDialog: { template: '<div />', props: ['visible', 'ungrouped', 'hasMore', 'loading', 'loadError'] },
  GroupMergeConfirmDialog: { template: '<div />', props: ['visible', 'sourceGroups', 'targetGroup', 'submitting', 'hasMore'] },
  GroupSplitDialog: { template: '<div />', props: ['visible', 'group', 'submitting'] },
  GroupPickerDialog: { template: '<div />' },
  RecommendationSection: { template: '<div />' },
  ResourceLibraryCollection: { template: '<div class="stub-collection" />' },
  ResourceLibraryFolderTree: { template: '<div />' },
  ResourceLibraryContextContent: { template: '<div />' },
  TypeCapsuleBar: { template: '<div />' },
  ResourceContextPanel: { template: '<div class="resource-context-panel"><slot /></div>' },
}

async function mountGrv(apiOverrides: Record<string, unknown> = {}): Promise<{ w: VueWrapper; api: Record<string, unknown> }> {
  const mgList = vi.fn(async () => ({ ok: true, data: [] }))
  const mgListUg = vi.fn(async () => ({ ok: true, data: [] }))
  const api: Record<string, unknown> = {
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderGet: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, size: 0 })),
    activityAdd: vi.fn(async () => ({ ok: true, data: { id: 'a1' } })),
    categoryList: vi.fn(async () => ({ ok: true, data: { categories: [] } })),
    categoriesForResource: vi.fn(async () => ({ ok: true, data: { categoryIds: [] } })),
    mediaGroupList: mgList,
    mediaGroupListUngrouped: mgListUg,
    mediaGroupGet: vi.fn(async () => ({ ok: true, data: null })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    mediaGroupCreate: vi.fn(async () => ({ ok: true, data: { groupId: 'mg_new' } })),
    mediaGroupAddMember: vi.fn(async () => ({ ok: true, data: { memberId: 'mgm_new' } })),
    mediaGroupChangeMain: vi.fn(async () => ({ ok: true })),
    mediaGroupMerge: vi.fn(async () => ({ ok: true })),
    mediaGroupSplit: vi.fn(async () => ({ ok: true, data: { newGroupId: 'mg_split' } })),
    mediaGroupDissolve: vi.fn(async () => ({ ok: true })),
    onMediaGroupsChanged: vi.fn(() => vi.fn()),
    ...apiOverrides,
  }
  Object.assign(window, { electronAPI: api })

  const router: Router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div />' } },
      { path: '/videos', name: 'videos', component: { template: '<div />' } },
    ],
  })
  await router.push({ name: 'videos' })
  await router.isReady()
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18nTest = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
  const w = mount(GenericResourceView, {
    props: { resourceType: 'Video' },
    global: { plugins: [pinia, router, i18nTest], stubs: GRV_STUBS },
  })
  await vi.waitFor(() => { expect(api.sqliteGetPageData).toHaveBeenCalled() }, { timeout: 3000 })
  await flushPromises()
  return { w, api }
}

describe('Part B｜GenericResourceView 资源组主视图接线', () => {
  it('B01 GRV 仍只有一个 useMediaGroups 调用与一套订阅（源码扫描）', () => {
    const owners = [
      'src/components/MyhubResourceViewSetup.ts',
      'src/components/myhub-resource-view/useMyhubMediaGroupActions.ts',
      'src/components/myhub-resource-view/useMyhubMediaGroupReadProjection.ts',
    ].map(path => readFileSync(resolve(process.cwd(), path), 'utf8'))
    const src = owners.join('\n')
    expect((src.match(/useMediaGroups\(\)/g) || []).length).toBe(1)
    expect((src.match(/mg\.subscribe\(/g) || []).length).toBe(1)
  })

  it('B02 group 点击（打开详情）→ 设置 selectedGroup 并打开原 MediaGroupDetailPanel', async () => {
    const group = makeGroup({ id: 'g10', displayName: '集成包' })
    const { w } = await mountGrv({
      mediaGroupList: vi.fn(async () => ({ ok: true, data: [group] })),
      mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    })
    const vm = w.vm
    if (!isGrvVm(vm)) throw new Error('GRV vm 缺少媒体组状态')
    vm.toggleViewMode()
    await flushPromises()
    expect(w.findComponent(ResourceLibraryGroupSection).exists()).toBe(true)
    await w.find('[data-testid="rlg-group-open-detail"]').trigger('click')
    await flushPromises()
    expect(vm.selectedGroup?.id).toBe('g10')
    expect(vm.showGroupDetailPanel).toBe(true)
    expect(w.find('.mg-detail-stub').exists()).toBe(true)
    w.unmount()
  })

  it('B03 创建/添加成员/更换主资源/合并/拆分/解散对话框仍由 GRV 持有', async () => {
    const { w } = await mountGrv()
    const vm = w.vm
    if (!isGrvVm(vm)) throw new Error('GRV vm 缺少媒体组状态')
    expect('showGroupCreateDialog' in vm).toBe(true)
    expect('showGroupSplitDialog' in vm).toBe(true)
    expect('showGroupAddMemberPicker' in vm).toBe(true)
    expect('showGroupChangeMainPicker' in vm).toBe(true)
    expect(vm.showGroupCreateDialog).toBe(false)
    w.unmount()
  })

  it('B04 change-main 继续传真实 expectedVersion（selectedGroup.version）', async () => {
    let captured: unknown = null
    const changeMain = vi.fn(async (input: unknown) => { captured = input; return { ok: true } })
    const { w } = await mountGrv({ mediaGroupChangeMain: changeMain })
    const vm = w.vm
    if (!isGrvVm(vm)) throw new Error('GRV vm 缺少媒体组状态')
    vm.selectedGroup = makeGroup({ id: 'gx', version: 7 })
    vm.changeMainSelected = 'm2'
    vm.groupMutating = false
    await vm.handleGroupChangeMainConfirm()
    await flushPromises()
    if (isRecordValue(captured)) {
      expect(readString(captured, 'groupId')).toBe('gx')
      expect(captured['newMainMemberId']).toBe('m2')
      expect(captured['expectedVersion']).toBe(7)
    } else {
      throw new Error('缺少 changeMain 载荷')
    }
    w.unmount()
  })

  it('B05 VERSION_CONFLICT 仍走既有 toast 提示（不吞掉）', async () => {
    const { w } = await mountGrv({
      mediaGroupChangeMain: vi.fn(async () => ({ ok: false, code: 'VERSION_CONFLICT', message: '' })),
    })
    const vm = w.vm
    if (!isGrvVm(vm)) throw new Error('GRV vm 缺少媒体组状态')
    vm.selectedGroup = makeGroup({ id: 'gy', version: 3 })
    vm.changeMainSelected = 'm2'
    vm.groupMutating = false
    await vm.handleGroupChangeMainConfirm()
    await flushPromises()
    const toast = vi.mocked(NotificationService.toast)
    expect(toast).toHaveBeenCalled()
    const call = toast.mock.calls[0]
    expect(call[0]).toBe('warning')
    w.unmount()
  })

  it('B06 grid/list 不回归：切换列表模式只更新 viewMode', async () => {
    const { w } = await mountGrv()
    const vm = w.vm
    if (!isGrvVm(vm)) throw new Error('GRV vm 缺少媒体组状态')
    expect(vm.viewMode).toBe('grid')
    vm.toggleGridList()
    expect(vm.viewMode).toBe('list')
    vm.toggleGridList()
    expect(vm.viewMode).toBe('grid')
    w.unmount()
  })

  it('B07 步骤④仅进入安全动作事件适配，仍未进入可用性探测（静态门禁）', () => {
    const grv = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceViewSetup.ts'), 'utf8')
    const page = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    const gs = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryGroupSection.vue'), 'utf8')
    const pageOwners = `${page}\n${grv}`
    expect(grv).toContain('useResourceLibraryActions(')
    expect(pageOwners).not.toContain('useResourceAvailabilityProbe(')
    expect(page).not.toContain('<AvailabilityHint')
    expect(gs).not.toContain('useResourceLibraryActions(')
    expect(gs).not.toContain('useResourceAvailabilityProbe(')
    expect(gs).not.toContain('AvailabilityHint')
  })
})

// ============================================================================
// Part C｜完整 AST 类型逃逸门禁（新组件 + 新测试）
// ============================================================================
describe('Part C｜AST 类型逃逸门禁', () => {
  function countKind(src: string, kind: ts.SyntaxKind): number {
    const sf = ts.createSourceFile('x.ts', src, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS)
    let n = 0
    function visit(node: ts.Node): void {
      if (node.kind === kind) n += 1
      ts.forEachChild(node, visit)
    }
    visit(sf)
    return n
  }

  it('C01 新组件脚本块 AST 零类型逃逸', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryGroupSection.vue'), 'utf8')
    const script = (src.split('<script setup lang="ts">')[1] || '').split('</script>')[0]
    expect(countKind(script, ts.SyntaxKind.AsExpression)).toBe(0)
    expect(countKind(script, ts.SyntaxKind.TypeAssertionExpression)).toBe(0)
    expect(countKind(script, ts.SyntaxKind.NonNullExpression)).toBe(0)
  })

  it('C02 新测试文件 AST 零类型逃逸', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/tests/round23-resource-library-group-section.spec.ts'), 'utf8')
    expect(countKind(src, ts.SyntaxKind.AsExpression)).toBe(0)
    expect(countKind(src, ts.SyntaxKind.TypeAssertionExpression)).toBe(0)
    expect(countKind(src, ts.SyntaxKind.NonNullExpression)).toBe(0)
  })
})
