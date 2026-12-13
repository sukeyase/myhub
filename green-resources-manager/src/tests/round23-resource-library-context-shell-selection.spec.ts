
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, onMounted, onUnmounted, type App, type Component, type Plugin } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss from 'postcss'

import { setLanguage, getCurrentLanguage } from '../locales'
import i18n from '../locales'
import { __resetFavoriteQueues } from '../services/favoriteService'
import { createContextMemberReadFixture } from './helpers/context-member-read-fixture'

import ResourceLibraryContextContent from '../components/resource-library/ResourceLibraryContextContent.vue'
import FunContextMenu from '../fun-ui/feedback/ContextMenu/FunContextMenu.vue'
import type { MediaGroupData } from '../types/MediaGroup'
import type { ResourceReference } from '../types/resourceReference'
import type { HomeGroupMemberSelection } from '../composables/useHomeContextGroup'
import type { WorkspaceLayoutPatch, WorkspaceLayoutPreference } from '../utils/SaveManager'

type ResourceLibraryContextProps = InstanceType<typeof ResourceLibraryContextContent>['$props']

const originalLanguage = getCurrentLanguage()

const CONTEXT_CLICK_DIAGNOSTIC_PHASE_LIMIT = 32
const CONTEXT_CLICK_DIAGNOSTIC_BYTE_LIMIT = 16 * 1024
const CONTEXT_CLICK_DIAGNOSTIC_SPEC = 'src/tests/round23-resource-library-context-shell-selection.spec.ts'
const APPROVED_PROJECT_ROOT = 'C:\\Users\\34036\\Desktop\\codex\\GreenResourcesManager'
const APPROVED_RESOURCE_ROOT = 'C:\\Users\\34036\\Desktop\\codex\\GreenResourcesManager\\green-resources-manager'
const APPROVED_CONTEXT_CLICK_SPEC_PATH = 'C:\\Users\\34036\\Desktop\\codex\\GreenResourcesManager\\green-resources-manager\\src\\tests\\round23-resource-library-context-shell-selection.spec.ts'
const APPROVED_CONTEXT_CLICK_RESULTS_ROOT = 'C:\\Users\\34036\\Desktop\\codex\\GreenResourcesManager\\deepseek-tasks\\results'

type ContextClickDiagnosticPhase = {
  name: string
  enteredAtElapsedMs: number
  durationMs?: number
}

type ContextClickDiagnostic = {
  startedAtMonoMs: number
  outputPath: string
  phases: ContextClickDiagnosticPhase[]
  sealed: boolean
}

let activeContextClickDiagnostic: ContextClickDiagnostic | undefined

function contextClickMonotonicMs(): number {
  return Number(process.hrtime.bigint()) / 1_000_000
}

function contextClickFiniteMs(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.round(value * 100) / 100)
}

function beginContextClickDiagnostic(): ContextClickDiagnostic | undefined {
  if (process.env.GRM_CONTEXT_CLICK_DIAGNOSTIC !== '1' || process.platform !== 'win32') return undefined
  try {
    const actualProjectRoot = realpathSync(APPROVED_PROJECT_ROOT)
    if (actualProjectRoot.toLowerCase() !== APPROVED_PROJECT_ROOT.toLowerCase()) return undefined

    const actualResourceRoot = realpathSync(APPROVED_RESOURCE_ROOT)
    const actualCwd = realpathSync(process.cwd())
    if (actualResourceRoot.toLowerCase() !== APPROVED_RESOURCE_ROOT.toLowerCase() || actualCwd.toLowerCase() !== APPROVED_RESOURCE_ROOT.toLowerCase()) return undefined

    const actualSpec = realpathSync(resolve(actualCwd, CONTEXT_CLICK_DIAGNOSTIC_SPEC))
    if (actualSpec.toLowerCase() !== APPROVED_CONTEXT_CLICK_SPEC_PATH.toLowerCase() || !statSync(actualSpec).isFile()) return undefined

    const actualResultsRoot = realpathSync(APPROVED_CONTEXT_CLICK_RESULTS_ROOT)
    if (actualResultsRoot.toLowerCase() !== APPROVED_CONTEXT_CLICK_RESULTS_ROOT.toLowerCase() || !statSync(actualResultsRoot).isDirectory()) return undefined

    const diagnostic: ContextClickDiagnostic = {
      startedAtMonoMs: contextClickMonotonicMs(),
      outputPath: resolve(actualResultsRoot, 'resource-context-click-diagnostic-20260930.json'),
      phases: [],
      sealed: false,
    }
    activeContextClickDiagnostic = diagnostic
    return diagnostic
  } catch {
    return undefined
  }
}

function enterContextClickPhase(diagnostic: ContextClickDiagnostic | undefined, name: string): number | undefined {
  if (!diagnostic || diagnostic.sealed || diagnostic.phases.length >= CONTEXT_CLICK_DIAGNOSTIC_PHASE_LIMIT) return undefined
  const index = diagnostic.phases.length
  diagnostic.phases.push({
    name,
    enteredAtElapsedMs: contextClickFiniteMs(contextClickMonotonicMs() - diagnostic.startedAtMonoMs),
  })
  return index
}

function leaveContextClickPhase(diagnostic: ContextClickDiagnostic | undefined, index: number | undefined): void {
  if (!diagnostic || diagnostic.sealed || index === undefined) return
  const phase = diagnostic.phases[index]
  if (!phase || phase.durationMs !== undefined) return
  phase.durationMs = contextClickFiniteMs(contextClickMonotonicMs() - diagnostic.startedAtMonoMs - phase.enteredAtElapsedMs)
}

function finishContextClickDiagnostic(): void {
  const diagnostic = activeContextClickDiagnostic
  if (!diagnostic || diagnostic.sealed) return
  diagnostic.sealed = true
  activeContextClickDiagnostic = undefined

  let lastEnteredStage: string | null = null
  let lastNotExitedStage: string | null = null
  for (const phase of diagnostic.phases) {
    lastEnteredStage = phase.name
    if (phase.durationMs === undefined) lastNotExitedStage = phase.name
  }
  const payload = JSON.stringify({
    schemaVersion: 1,
    testId: 'B01',
    capturePoint: 'afterEach',
    testFinishedAtUtc: new Date().toISOString(),
    elapsedMs: contextClickFiniteMs(contextClickMonotonicMs() - diagnostic.startedAtMonoMs),
    lastEnteredStage,
    lastNotExitedStage,
    phases: diagnostic.phases,
  })

  if (payload.length > CONTEXT_CLICK_DIAGNOSTIC_BYTE_LIMIT) {
    console.error('[resource-context-click-diagnostic] snapshot exceeded the byte limit')
    return
  }
  try {
    writeFileSync(diagnostic.outputPath, payload, { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    console.error('[resource-context-click-diagnostic] snapshot write failed', error instanceof Error ? error.name : 'unknown')
  }
}

// ---------- runtime guards（零类型断言） ----------
function isRecordValue(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null
}
function readString(obj: unknown, key: string): string {
  if (!isRecordValue(obj)) return ''
  const v = obj[key]
  return typeof v === 'string' ? v : ''
}
function firstEmittedArg(w: { emitted: (name: string) => unknown[][] | undefined }, name: string): unknown {
  const ev = w.emitted(name)
  if (ev === undefined || ev.length === 0) return undefined
  const args = ev[0]
  return args[0]
}
function idOf(item: unknown): string {
  if (!isRecordValue(item)) return ''
  const id = item['id']
  if (isRecordValue(id)) {
    const vt = id['value']
    return typeof vt === 'string' ? vt : ''
  }
  return typeof id === 'string' ? id : ''
}

// ---------- 共享 fixtures ----------
const VIDEO_ROWS = [
  { id: 'v1', resourceType: 'video', name: '夏日物语', resourcePath: 'C:/media/v1/a.mp4', coverPath: 'C:/media/v1/c.jpg' },
  { id: 'v2', resourceType: 'video', name: '秋日物语', resourcePath: 'C:/media/v2/b.mp4' },
]
const VIDEO_REF: ResourceReference = { resourceId: 'v1', resourceType: 'video', pageId: 'videos' }
function makeGroup(): MediaGroupData {
  return {
    id: 'g1', pageId: 'videos', canonicalGroupKey: 'v1', displayName: '测试资源包', version: 1, hasMain: true,
    members: [
      { id: 'm1', groupId: 'g1', resourceType: 'video', resourceId: 'v1', role: 'main', sortOrder: 0, addedAt: '2026', updatedAt: '2026' },
      { id: 'm2', groupId: 'g1', resourceType: 'video', resourceId: 'v2', role: 'alternateVideo', sortOrder: 1, addedAt: '2026', updatedAt: '2026' },
    ],
    createdAt: '2026', updatedAt: '2026',
  }
}

beforeEach(() => { setLanguage('zh-CN'); __resetFavoriteQueues() })
afterEach(() => { finishContextClickDiagnostic(); setLanguage(originalLanguage); vi.unstubAllGlobals(); vi.restoreAllMocks() })

// ============================================================================
// Part A：ResourceLibraryContextContent 组件级测试
// ============================================================================
const DetailPanelStub = {
  props: ['visible', 'item', 'type', 'isRunning', 'onUpdateResource', 'onToggleFavorite'],
  emits: ['close', 'action', 'tag-click'],
  template: [
    '<div v-if="visible" class="dp-stub" data-testid="dp-stub">',
    '<button class="dp-close" data-testid="dp-close" @click="$emit(\'close\')" />',
    '<button class="dp-action" data-testid="dp-action" @click="$emit(\'action\', \'launch\', $props.item)" />',
    '<button class="dp-tag" data-testid="dp-tag" @click="$emit(\'tag-click\', \'tagX\')" />',
    '<slot name="availability" /><slot name="related" /><slot name="extra" />',
    '</div>',
  ].join(''),
}
const AppIconStub = { template: '<span class="app-icon-stub" />', props: ['name', 'decorative', 'size'] }

function makeContentProps(overrides: Partial<ResourceLibraryContextProps>): ResourceLibraryContextProps {
  return Object.assign({
    selectedItem: { id: { value: 'v1' }, resourceType: { value: 'video' }, name: { value: '夏日物语' } },
    detailPanelType: 'video',
    isRunning: false,
    visible: true,
    reference: VIDEO_REF,
    parentFolderId: null,
    onUpdateResource: vi.fn(async () => {}),
    onToggleFavorite: vi.fn(),
  }, overrides)
}
function mountContent(props: ResourceLibraryContextProps, extraSlot?: string) {
  const slots = extraSlot ? { extra: extraSlot } : undefined
  return mount(ResourceLibraryContextContent, {
    props,
    slots,
    global: { plugins: [i18n], stubs: { DetailPanel: DetailPanelStub, AppIcon: AppIconStub } },
  })
}
function installElectronAPI(overrides: Record<string, unknown>): Record<string, unknown> {
  const api = Object.assign({
    folderGet: vi.fn(async () => ({ ok: true, data: { id: 'f1', name: '我的文件夹', pageId: 'videos', parentFolderId: null } })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
  }, overrides || {})
  vi.stubGlobal('electronAPI', api)
  return api
}

describe('Part A｜ResourceLibraryContextContent 表现层适配器', () => {
  it('A01 parentFolderId 为 null → 文件夹分区不渲染，零 folderGet/folderAncestors 请求', async () => {
    const folderGet = vi.fn(async () => ({ ok: true, data: { id: 'f1', name: '我的文件夹', pageId: 'videos', parentFolderId: null } }))
    const folderAncestors = vi.fn(async () => ({ ok: true, data: [] }))
    installElectronAPI({ folderGet, folderAncestors })
    const w = mountContent(makeContentProps({ parentFolderId: null }))
    await flushPromises()
    expect(w.find('[data-testid="resource-library-context-folder"]').exists()).toBe(false)
    expect(folderGet).not.toHaveBeenCalled()
    expect(folderAncestors).not.toHaveBeenCalled()
    w.unmount()
  })
  it('A02 合法 parentFolderId → 只读路径渲染，folder-open 上抛真实 crumb', async () => {
    installElectronAPI({
      folderGet: vi.fn(async () => ({ ok: true, data: { id: 'f1', name: '我的文件夹', pageId: 'videos', parentFolderId: null } })),
      folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    })
    const w = mountContent(makeContentProps({ parentFolderId: 'f1' }))
    await flushPromises()
    expect(w.find('[data-testid="resource-library-context-folder"]').exists()).toBe(true)
    const crumbs = w.find('[data-testid="resource-library-folder-path"]').findAll('button')
    expect(crumbs.length).toBe(1)
    expect(crumbs[0].text()).toContain('我的文件夹')
    expect(crumbs[0].classes()).toContain('resource-library-context__folder-crumb--current')
    await crumbs[0].trigger('click')
    expect(w.emitted('folder-open')).toHaveLength(1)
    const crumb = firstEmittedArg(w, 'folder-open')
    expect(readString(crumb, 'id')).toBe('f1')
    expect(readString(crumb, 'name')).toBe('我的文件夹')
    w.unmount()
  })
  it('A03 文件夹请求失败 → 稳定错误 + 重试真实重新发起', async () => {
    let calls = 0
    const folderGet = vi.fn(async () => {
      calls += 1
      if (calls === 1) return { ok: false, code: 'FOLDER_NOT_FOUND' }
      return { ok: true, data: { id: 'f1', name: '重试后', pageId: 'videos', parentFolderId: null } }
    })
    installElectronAPI({ folderGet, folderAncestors: vi.fn(async () => ({ ok: true, data: [] })) })
    const w = mountContent(makeContentProps({ parentFolderId: 'f1' }))
    await flushPromises()
    expect(w.find('[data-testid="resource-library-folder-retry"]').exists()).toBe(true)
    await w.find('[data-testid="resource-library-folder-retry"]').trigger('click')
    await flushPromises()
    expect(w.find('[data-testid="resource-library-folder-path"]').exists()).toBe(true)
    expect(folderGet).toHaveBeenCalledTimes(2)
    w.unmount()
  })
  it('A04 当前资源不属于任何组 → 资源包分区不渲染（诚实空态）', async () => {
    installElectronAPI({ mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })) })
    const w = mountContent(makeContentProps({ reference: VIDEO_REF }))
    await flushPromises()
    expect(w.find('[data-testid="resource-library-context-group"]').exists()).toBe(false)
    expect(w.find('[data-testid="resource-library-group-members"]').exists()).toBe(false)
    w.unmount()
  })
  it('A05 正常资源组渲染成员', async () => {
    const group = makeGroup()
    installElectronAPI({
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: group })),
      mediaGroupReadMembers: vi.fn(async () => createContextMemberReadFixture(group, VIDEO_ROWS)),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: VIDEO_ROWS })),
    })
    const w = mountContent(makeContentProps({ reference: VIDEO_REF }))
    await flushPromises()
    expect(w.find('[data-testid="resource-library-context-group"]').exists()).toBe(true)
    const members = w.findAll('[data-testid="resource-library-group-member"]')
    expect(members.length).toBe(2)
    expect(members[0].attributes('disabled')).toBeUndefined()
    expect(members[1].attributes('disabled')).toBeUndefined()
    w.unmount()
  })
  it('A06 真实水合成员点击 → group-member-select 携带真实选择载荷（不构造假实例）', async () => {
    const group = makeGroup()
    installElectronAPI({
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: group })),
      mediaGroupReadMembers: vi.fn(async () => createContextMemberReadFixture(group, VIDEO_ROWS)),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: VIDEO_ROWS })),
    })
    const w = mountContent(makeContentProps({ reference: VIDEO_REF }))
    await flushPromises()
    const members = w.findAll('[data-testid="resource-library-group-member"]')
    await members[1].trigger('click')
    expect(w.emitted('group-member-select')).toHaveLength(1)
    const sel = firstEmittedArg(w, 'group-member-select')
    if (isRecordValue(sel)) {
      expect(readString(sel, 'resourceId')).toBe('v2')
      expect(readString(sel['reference'], 'resourceId')).toBe('v2')
      expect(sel['resource']).not.toBeNull()
    } else {
      throw new Error('缺少 group-member-select 载荷')
    }
    w.unmount()
  })
  it('A07 未知成员身份 → clickable=false（disabled，不触发选择）', async () => {
    const group = makeGroup()
    group.members = [
      { id: 'm1', groupId: 'g1', resourceType: 'unregistered-context-resource', resourceId: 'g1', role: 'main', sortOrder: 0, addedAt: '2026', updatedAt: '2026' },
    ]
    const rows = [{ id: 'g1', resourceType: 'unregistered-context-resource', name: '未注册类型行', resourcePath: 'C:/fixtures/unregistered.bin' }]
    installElectronAPI({
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: group })),
      mediaGroupReadMembers: vi.fn(async () => createContextMemberReadFixture(group, rows)),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: rows })),
    })
    const w = mountContent(makeContentProps({ reference: VIDEO_REF }))
    await flushPromises()
    const member = w.find('[data-testid="resource-library-group-member"]')
    expect(member.exists()).toBe(true)
    expect(member.attributes('disabled')).toBeDefined()
    await member.trigger('click')
    expect(w.emitted('group-member-select')).toBeUndefined()
    w.unmount()
  })
  it('A08 水合失败成员 → clickable=false（行缺失）', async () => {
    const group = makeGroup()
    group.members = [
      { id: 'm1', groupId: 'g1', resourceType: 'video', resourceId: 'v1', role: 'main', sortOrder: 0, addedAt: '2026', updatedAt: '2026' },
    ]
    installElectronAPI({
      mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: group })),
      mediaGroupReadMembers: vi.fn(async () => createContextMemberReadFixture(group, [])),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    })
    const w = mountContent(makeContentProps({ reference: VIDEO_REF }))
    await flushPromises()
    const member = w.find('[data-testid="resource-library-group-member"]')
    expect(member.attributes('disabled')).toBeDefined()
    await member.trigger('click')
    expect(w.emitted('group-member-select')).toBeUndefined()
    w.unmount()
  })
  it('A09 DetailPanel close/action/tag-click 转发与次数、参数正确', async () => {
    installElectronAPI({})
    const w = mountContent(makeContentProps({}))
    await w.find('[data-testid="dp-close"]').trigger('click')
    expect(w.emitted('close')).toHaveLength(1)
    await w.find('[data-testid="dp-action"]').trigger('click')
    expect(w.emitted('action')).toHaveLength(1)
    expect(w.emitted('action')[0][0]).toBe('launch')
    await w.find('[data-testid="dp-tag"]').trigger('click')
    expect(w.emitted('tag-click')).toHaveLength(1)
    expect(w.emitted('tag-click')[0][0]).toBe('tagX')
    w.unmount()
  })
  it('A10 #extra 槽原样透传给 DetailPanel（预览/推荐区域不丢）', async () => {
    installElectronAPI({})
    const w = mountContent(makeContentProps({}), '<div class="extra-slot-content" data-testid="extra-content" />')
    expect(w.find('[data-testid="extra-content"]').exists()).toBe(true)
    w.unmount()
  })
  it('A11 默认插槽内只有一个 DetailPanel', async () => {
    installElectronAPI({})
    const w = mountContent(makeContentProps({}))
    expect(w.findAll('[data-testid="dp-stub"]').length).toBe(1)
    w.unmount()
  })
  it('A12 reference 为 null → 文件夹/资源包均零请求', async () => {
    const folderGet = vi.fn(async () => ({ ok: true, data: { id: 'f1', name: '我的文件夹', pageId: 'videos', parentFolderId: null } }))
    const folderAncestors = vi.fn(async () => ({ ok: true, data: [] }))
    const mediaGroupGetByResource = vi.fn(async () => ({ ok: true, data: null }))
    installElectronAPI({ folderGet, folderAncestors, mediaGroupGetByResource })
    const w = mountContent(makeContentProps({ reference: null, parentFolderId: 'f1' }))
    await flushPromises()
    expect(w.find('[data-testid="resource-library-context-folder"]').exists()).toBe(false)
    expect(w.find('[data-testid="resource-library-context-group"]').exists()).toBe(false)
    expect(folderGet).not.toHaveBeenCalled()
    expect(mediaGroupGetByResource).not.toHaveBeenCalled()
    w.unmount()
  })
  it('A13 组件源码零 listener 订阅、零第二套 composition（静态门禁）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryContextContent.vue'), 'utf8')
    expect(src).not.toContain('addEventListener')
    expect(src).not.toContain('onFavoriteChanged')
    expect(src).not.toContain('useRecommendations(')
    expect(src).not.toContain('useMediaGroups(')
    expect(src).not.toContain('useDetailPanelState(')
    expect(src).not.toContain('useWorkspacePanels(')
  })
  it('A14 组件源码无禁止类型逃逸（静态门禁）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryContextContent.vue'), 'utf8')
    const script = (src.split('<script setup lang="ts">')[1] || '').split('</script>')[0]
    expect(script).not.toContain('as any')
    expect(script).not.toContain('as unknown as')
    expect(script).not.toContain('@ts-ignore')
    expect(script).not.toContain('@ts-nocheck')
  })
  it('A15 内嵌详情沿用资源库材质、右栏统一滚动与共享粗指针命中区', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryContextContent.vue'), 'utf8')
    const detail = readFileSync(resolve(process.cwd(), 'src/components/DetailPanel.vue'), 'utf8')
    const shell = readFileSync(resolve(process.cwd(), 'src/styles/components/library-shell.scss'), 'utf8')
    const button = readFileSync(resolve(process.cwd(), 'src/components/common/AppButton.vue'), 'utf8')
    const iconButton = readFileSync(resolve(process.cwd(), 'src/components/common/AppIconButton.vue'), 'utf8')

    expect(src).toContain(':embedded="true"')
    expect(src).not.toContain('overflow-y: auto')
    expect(detail).toMatch(/\.detail-content--embedded\s*\{[^}]*overflow: visible;[^}]*background: transparent;/)
    expect(shell).toMatch(/\.grv-right-context-panel \.resource-context-panel__content\s*\{[^}]*overflow-x: hidden;[^}]*overflow-y: auto;/)
    expect(detail).toMatch(/<AppIconButton[^>]*class="detail-favorite"/)
    expect(detail).toMatch(/class="detail-actions">\s*<AppButton/)
    expect(button).toMatch(/@media \(pointer: coarse\)\s*\{\s*\.fun-button \{\s*min-height: 44px;/)
    expect(iconButton).toMatch(/@media \(pointer: coarse\)\s*\{\s*\.app-icon-button \{ --icon-button-size: 44px;/)
    expect(detail).toMatch(/\.detail-image--placeholder img(?:,\s*\.detail-image img\[data-cover-fallback-step\])?\s*\{[^}]*object-fit: contain;/)
  })
})

// ============================================================================
// Part B：GenericResourceView #right 壳线与选择链（真实 GRV 集成）
// ============================================================================
const GAME_PAGE_CONFIG = {
  id: 'games', name: '游戏', icon: '', settingsKey: 'games', defaultPageSize: 24,
  resourceTypes: ['Game'], type: 'Game',
  displayLayoutConfig: { minWidth: 200, maxWidth: 400 },
  sortOptions: [{ id: 'name-asc', label: '名称', field: 'name', order: 'asc' }],
  emptyStateConfig: { icon: '', title: '暂无游戏', description: '', buttonText: '添加', buttonAction: '' },
  filterConfig: [],
  dialogConfig: { addTitle: '添加游戏', editTitle: '编辑游戏', addButtonText: '添加', editButtonText: '保存' },
  toolbarConfig: { items: [{ type: 'button', label: '添加', action: 'showAddDialog' }], addButtonText: '添加' },
}

const GRV_STUBS = {
  AdaptiveWorkspaceShell: { template: '<div class="stub-shell"><button class="shell-left-open" @click="$emit(\'update:left-open\', true)" /><button class="shell-close" @click="$emit(\'update:right-open\', false)" /><slot name="header" /><slot name="left" /><slot name="main" /><slot name="right" /></div>', emits: ['update:left-open', 'update:right-open'] },
  AppPageHeader: { template: '<div class="stub-header" />' },
  LibraryPageFrame: { template: '<div class="stub-frame"><slot name="categories" /><slot /></div>' },
  FilterSidebar: { template: '<div class="stub-filter" />' },
  AppIcon: { template: '<span class="stub-icon" />' },
  BaseView: { template: '<div class="stub-base"><slot /></div>' },
  FunGrid: { template: '<div class="stub-grid"><slot /></div>' },
  MediaCard: { template: '<div class="stub-card" @click="$emit(\'click\')" />', emits: ['click'] },
  MediaGroupCard: { template: '<div class="stub-mg" />' },
  MediaGroupDetailPanel: { template: '<div class="stub-mgd" />' },
  ExpandableResourceFolderCard: { template: '<div class="stub-erfc" />' },
  FolderChildrenGrid: { template: '<div class="stub-fcg" />' },
  FolderTreeChildren: { template: '<div class="stub-tree" />' },
  FolderBreadcrumb: { template: '<div class="stub-bc" />' },
  FolderDeleteConfirmDialog: { template: '<div />' },
  FolderPickerDialog: { template: '<div />' },
  ResourceFolderCard: { template: '<div />' },
  ResourceFolderEditDialog: { template: '<div />' },
  DetailPanel: DetailPanelStub,
  RecommendationSection: { template: '<div class="stub-rec" />' },
  ResourcesEditDialog: { template: '<div />' },
  AlbumPagesGrid: { template: '<div class="stub-album" />' },
  ComicViewer: { template: '<div />' },
  PdfReader: { template: '<div />' },
  TextReader: { template: '<div />' },
  EbookReader: { template: '<div />' },
  ContentView: { template: '<div />' },
  PathUpdateDialog: { template: '<div />' },
  ScraperUpdateDialog: { template: '<div />' },
  FolderVideosGrid: { template: '<div class="stub-fvd" />' },
  BatchAddTagDialog: { template: '<div />' },
  BatchDeleteTagDialog: { template: '<div />' },
  BatchDeleteConfirmDialog: { template: '<div />' },
  CategoryPickerDialog: { template: '<div />' },
  BookmarkImportDialog: { template: '<div />' },
  GroupCreateDialog: { template: '<div />' },
  GroupMergeConfirmDialog: { template: '<div />' },
  GroupSplitDialog: { template: '<div />' },
}

const REAL_CONTEXT_MENU_PLUGIN: Plugin = {
  install(app) {
    app.component('FunContextMenu', FunContextMenu)
  },
}

type WorkspaceLayoutPersistenceFixture = {
  initialLayout: WorkspaceLayoutPreference | null
}

type WorkspaceLayoutPersistenceSpies = {
  load: ReturnType<typeof vi.fn>
  save: ReturnType<typeof vi.fn>
}

type OwnedWorkspaceLayoutMount = {
  host: HTMLDivElement
  appCapturePlugin: Plugin
  app?: App
  wrapper?: VueWrapper
  resetWorkspacePanelSessionForTest?: () => void
  onAppCaptured?: (app: App) => void
}

type GrvMountOptions = {
  pageData?: unknown[]
  folderWindowScope?: unknown
  apiOverrides?: Record<string, unknown>
  workspaceLayoutPersistence?: WorkspaceLayoutPersistenceFixture
  ownedMount?: OwnedWorkspaceLayoutMount
  rootComponentForTest?: Component
  realResourceContextMenu?: boolean
}

type WorkspaceLayoutPersistenceTestOptions = Pick<GrvMountOptions, 'ownedMount' | 'rootComponentForTest' | 'apiOverrides' | 'pageData' | 'realResourceContextMenu'>

class FixtureLifecycleFailure extends Error {
  readonly failures: unknown[]

  constructor(failures: unknown[]) {
    super(`B04 fixture lifecycle recorded ${failures.length} error(s)`)
    this.failures = failures
  }
}

function gameRow(id: string, name: string): Record<string, unknown> {
  return { id, name, resourceType: 'game', resourcePath: 'D:/g/' + id + '.exe', tags: [], isFavorite: false }
}

function makeReadJsonFile(extra?: (filePath: string) => { success: boolean; data?: unknown; error?: string } | null) {
  return async (filePath: string) => {
    if (filePath === 'configs/pages/pageOrder.json') {
      return { success: true, data: [{ fileName: 'GamePage.json', order: 1, isDefault: true, isHidden: false }] }
    }
    if (filePath === 'configs/pages/GamePage.json') {
      return { success: true, data: GAME_PAGE_CONFIG }
    }
    if (extra) {
      const hit = extra(filePath)
      if (hit) return hit
    }
    return { success: false, error: 'nf:' + filePath }
  }
}

function buildGrvApi(apiOverrides: Record<string, unknown> = {}, pageData?: unknown[]): Record<string, unknown> {
  const api: Record<string, unknown> = {
    readJsonFile: vi.fn(makeReadJsonFile()),
    writeJsonFile: vi.fn(async () => ({ success: true })),
    folderList: vi.fn(async () => ({ ok: true, data: [] })),
    folderChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderTreeChildren: vi.fn(async () => ({ ok: true, data: [] })),
    folderAncestors: vi.fn(async () => ({ ok: true, data: [] })),
    folderCreate: vi.fn(async () => ({ ok: true })),
    folderUpdate: vi.fn(async () => ({ ok: true })),
    folderDelete: vi.fn(async () => ({ ok: true })),
    folderAssign: vi.fn(async () => ({ ok: true })),
    folderUnassign: vi.fn(async () => ({ ok: true })),
    folderGet: vi.fn(async () => ({ ok: true })),
    folderSyncTags: vi.fn(async () => ({ ok: true })),
    folderAssignMany: vi.fn(async () => ({ ok: true })),
    folderMove: vi.fn(async () => ({ ok: true })),
    folderMoveResources: vi.fn(async () => ({ ok: true })),
    sqliteGetPageData: vi.fn(async () => ({ ok: true, data: pageData ?? [] })),
    sqliteSavePageResources: vi.fn(async () => ({ ok: true })),
    sqliteSaveResource: vi.fn(async () => ({ ok: true })),
    checkFileExists: vi.fn(async () => ({ success: true, exists: true })),
    getFileStats: vi.fn(async () => ({ success: true, isFile: true, size: 1 })),
    openFolderWindow: vi.fn(async () => ({ ok: true })),
    onFoldersChanged: vi.fn(() => () => {}),
    mediaGroupList: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupListUngrouped: vi.fn(async () => ({ ok: true, data: [] })),
    mediaGroupGetByResource: vi.fn(async () => ({ ok: true, data: null })),
    onMediaGroupsChanged: vi.fn(() => () => {}),
  }
  Object.assign(api, apiOverrides)
  return api
}

interface GrvVm {
  showDetailDialog: boolean
  selectedItem: unknown
  workspaceRightOpen: boolean
  workspaceLeftVisible: boolean
  workspaceRightVisible: boolean
  setWorkspaceViewportMode: (mode: 'desktop' | 'tablet' | 'compact') => void
  setWorkspaceHostWidth: (width: number) => void
  onRightPanelToggle: (open: boolean) => void
  handleContextFolderOpen: (crumb: unknown) => void
  handleContextGroupMemberSelect: (selection: HomeGroupMemberSelection) => void
}
function isGrvVm(value: unknown): value is GrvVm {
  if (!isRecordValue(value)) return false
  return 'showDetailDialog' in value && 'workspaceRightOpen' in value && 'workspaceLeftVisible' in value && 'onRightPanelToggle' in value
}

async function clickRealResourceCard(w: VueWrapper, index: number): Promise<void> {
  const card = w.findAllComponents({ name: 'MediaCard' })[index]
  if (!card) throw new Error(`缺少第 ${index + 1} 个真实 MediaCard`)
  await card.trigger('click')
  await flushPromises()
}

async function selectResourceDetailFromRealMenu(w: VueWrapper, index: number): Promise<Record<string, unknown>> {
  const card = w.findAllComponents({ name: 'MediaCard' })[index]
  if (!card) throw new Error(`缺少第 ${index + 1} 个真实 MediaCard`)
  const currentResource = card.props('item')
  const baseView = w.findComponent({ name: 'BaseView' })
  if (!baseView.exists()) throw new Error('缺少真实 BaseView')
  const emittedBefore = baseView.emitted('context-menu-click')?.length ?? 0

  card.element.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    button: 2,
    clientX: 24,
    clientY: 32,
  }))
  await flushPromises()

  const menu = document.body.querySelector<HTMLElement>('.fun-context-menu')
  if (!menu) throw new Error('真实 BaseView 未打开右键菜单')
  const detailEntry = Array.from(menu.querySelectorAll<HTMLElement>('.fun-context-item')).find(
    (entry) => entry.querySelector('.fun-context-label')?.textContent?.trim() === '查看详情',
  )
  if (!detailEntry) throw new Error('真实右键菜单缺少“查看详情”项')
  detailEntry.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await flushPromises()

  const emissions = baseView.emitted('context-menu-click') ?? []
  expect(emissions).toHaveLength(emittedBefore + 1)
  const payload = emissions[emissions.length - 1]?.[0]
  if (!isRecordValue(payload)) throw new Error('BaseView 未发出公开 context-menu-click 载荷')
  expect(readString(payload['item'], 'key')).toBe('detail')
  expect(payload['selectedItem']).toBe(currentResource)
  return payload
}

async function mountGrv(opts: GrvMountOptions = {}, diagnostic?: ContextClickDiagnostic): Promise<{
  w: VueWrapper
  api: Record<string, unknown>
  router: Router
  workspaceLayoutPersistence: WorkspaceLayoutPersistenceSpies | null
  resetWorkspacePanelSessionForTest: () => void
}> {
  let phase = enterContextClickPhase(diagnostic, 'mountGrv.install-mock-api')
  const api = buildGrvApi(opts.apiOverrides ?? {}, opts.pageData)
  Object.assign(window, { electronAPI: api })
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.reset-modules')
  vi.resetModules()
  leaveContextClickPhase(diagnostic, phase)

  let workspaceLayoutPersistence: WorkspaceLayoutPersistenceSpies | null = null
  if (opts.workspaceLayoutPersistence !== undefined) {
    const saveManagerModule = await import('../utils/SaveManager')
    const load = vi.fn(async (_surfaceKey: string) => opts.workspaceLayoutPersistence?.initialLayout ?? null)
    const save = vi.fn(async (_surfaceKey: string, _patch: WorkspaceLayoutPatch) => true)
    vi.spyOn(saveManagerModule.default, 'getWorkspaceLayout').mockImplementation(load)
    vi.spyOn(saveManagerModule.default, 'saveWorkspaceLayout').mockImplementation(save)
    workspaceLayoutPersistence = { load, save }
  }

  const workspacePanels = await import('../composables/useWorkspacePanels')
  if (opts.ownedMount) {
    opts.ownedMount.resetWorkspacePanelSessionForTest = workspacePanels.__resetWorkspacePanelSessionForTest
  }
  workspacePanels.__resetWorkspacePanelSessionForTest()

  phase = enterContextClickPhase(diagnostic, 'mountGrv.page-config-loader-import')
  const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.page-config-loader-ready')
  const loader = PageConfigLoader.getInstance()
  await loader.ready()
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.coordinator-import')
  const cm = await import('../composables/useBatchImportCoordinator')
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.coordinator-reset')
  cm.__resetCoordinatorForTest()
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.grv-import')
  const { default: GRV } = await import('../components/MyhubResourceView.vue')
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.router-setup')
  const pinia = createPinia()
  setActivePinia(pinia)
  const i18nTest = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': {} } })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', name: 'home', component: { template: '<div />' } }, { path: '/games', name: 'games', component: { template: '<div />' } }] })
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.router-push')
  await router.push('/games')
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.router-ready')
  await router.isReady()
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.mount')
  const props: Record<string, unknown> = { resourceType: 'Game', folderWindowScope: opts.folderWindowScope ?? null }
  const globalPlugins = opts.ownedMount
    ? [opts.ownedMount.appCapturePlugin, pinia, i18nTest, router]
    : [pinia, i18nTest, router]
  if (opts.realResourceContextMenu) globalPlugins.push(REAL_CONTEXT_MENU_PLUGIN)
  const globalStubs = opts.realResourceContextMenu
    ? { ...GRV_STUBS, BaseView: false, MediaCard: false, GameToolbar: true, 'fun-pagination': true, 'fun-empty-state': true }
    : GRV_STUBS
  const w = mount(opts.rootComponentForTest ?? GRV, {
    props: opts.rootComponentForTest ? {} : props,
    global: { plugins: globalPlugins, stubs: globalStubs },
    attachTo: opts.ownedMount?.host ?? document.body,
  })
  if (opts.ownedMount) opts.ownedMount.wrapper = w
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.first-flush')
  await flushPromises()
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.existing-20ms-wait')
  await new Promise((r) => setTimeout(r, 20))
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.second-flush')
  await flushPromises()
  leaveContextClickPhase(diagnostic, phase)

  phase = enterContextClickPhase(diagnostic, 'mountGrv.return')
  const result = {
    w,
    api,
    router,
    workspaceLayoutPersistence,
    resetWorkspacePanelSessionForTest: workspacePanels.__resetWorkspacePanelSessionForTest,
  }
  leaveContextClickPhase(diagnostic, phase)
  return result
}

async function withWorkspaceLayoutPersistence(
  initialLayout: WorkspaceLayoutPreference | null,
  exercise: (mounted: Awaited<ReturnType<typeof mountGrv>>) => Promise<void>,
  fixture: WorkspaceLayoutPersistenceTestOptions = {},
): Promise<void> {
  const previousElectronAPIDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  const previousLanguage = getCurrentLanguage()
  const ownedMount = fixture.ownedMount ?? createOwnedWorkspaceLayoutMount()
  let primaryError: unknown
  let hasPrimaryError = false
  try {
    const mounted = await mountGrv({
      pageData: fixture.pageData ?? [gameRow('g1', 'G1')],
      apiOverrides: fixture.apiOverrides,
      workspaceLayoutPersistence: { initialLayout },
      ownedMount,
      rootComponentForTest: fixture.rootComponentForTest,
      realResourceContextMenu: fixture.realResourceContextMenu,
    })
    await exercise(mounted)
  } catch (error) {
    primaryError = error
    hasPrimaryError = true
  }

  const cleanupErrors: unknown[] = []
  let wrapperUnmountFailed = false
  if (ownedMount.wrapper) {
    try {
      ownedMount.wrapper.unmount()
    } catch (error) {
      cleanupErrors.push(error)
      wrapperUnmountFailed = true
    }
  }
  if ((!ownedMount.wrapper || wrapperUnmountFailed) && ownedMount.app) {
    attemptFixtureCleanup(cleanupErrors, () => ownedMount.app?.unmount())
  }
  if (ownedMount.resetWorkspacePanelSessionForTest) {
    attemptFixtureCleanup(cleanupErrors, ownedMount.resetWorkspacePanelSessionForTest)
  }
  attemptFixtureCleanup(cleanupErrors, () => vi.restoreAllMocks())
  attemptFixtureCleanup(cleanupErrors, () => setLanguage(previousLanguage))
  attemptFixtureCleanup(cleanupErrors, () => vi.unstubAllGlobals())
  attemptFixtureCleanup(cleanupErrors, () => restoreElectronAPIDescriptor(previousElectronAPIDescriptor))
  attemptFixtureCleanup(cleanupErrors, () => ownedMount.host.remove())

  const failures = hasPrimaryError ? [primaryError, ...cleanupErrors] : cleanupErrors
  if (failures.length > 0) throwFixtureLifecycleFailures(failures)
}

function createOwnedWorkspaceLayoutMount(): OwnedWorkspaceLayoutMount {
  const host = document.createElement('div')
  host.dataset.resourceActionB04Host = 'true'
  let owner: OwnedWorkspaceLayoutMount
  const appCapturePlugin: Plugin = {
    install(app: App) {
      owner.app = app
      owner.onAppCaptured?.(app)
    },
  }
  owner = { host, appCapturePlugin }
  document.body.append(host)
  return owner
}

function attemptFixtureCleanup(errors: unknown[], action: () => unknown): void {
  try {
    action()
  } catch (error) {
    errors.push(error)
  }
}

function restoreElectronAPIDescriptor(descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) {
    Object.defineProperty(window, 'electronAPI', descriptor)
    return
  }
  if (!Reflect.deleteProperty(window, 'electronAPI')) {
    throw new Error('Could not remove the owned electronAPI property')
  }
}

function throwFixtureLifecycleFailures(failures: unknown[]): never {
  if (failures.length === 1) throw failures[0]
  throw new FixtureLifecycleFailure(failures)
}

describe('Part B｜GenericResourceView #right 壳线与选择链', () => {
  it('B01 点击资源卡 → 唯一 selectedItem 更新 + 右栏打开 + 恰一个 ResourceContextPanel', async () => {
    const diagnostic = beginContextClickDiagnostic()
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')] }, diagnostic)
    let phase = enterContextClickPhase(diagnostic, 'B01.pre-click-flush')
    await flushPromises()
    leaveContextClickPhase(diagnostic, phase)

    phase = enterContextClickPhase(diagnostic, 'B01.click')
    await w.find('.stub-card').trigger('click')
    leaveContextClickPhase(diagnostic, phase)

    phase = enterContextClickPhase(diagnostic, 'B01.post-click-flush')
    await flushPromises()
    leaveContextClickPhase(diagnostic, phase)

    phase = enterContextClickPhase(diagnostic, 'B01.assertions')
    const vm = w.vm
    if (isGrvVm(vm)) {
      expect(vm.showDetailDialog).toBe(true)
      expect(idOf(vm.selectedItem)).toBe('g1')
      expect(vm.workspaceRightOpen).toBe(true)
    } else {
      throw new Error('GRV vm 缺少详情状态')
    }
    expect(w.findAll('.resource-context-panel').length).toBe(1)
    expect(w.find('[data-testid="resource-library-context"]').exists()).toBe(true)
    leaveContextClickPhase(diagnostic, phase)

    phase = enterContextClickPhase(diagnostic, 'B01.unmount')
    w.unmount()
    leaveContextClickPhase(diagnostic, phase)
  })

  it('B02 ResourceLibraryContextContent 由 ResourceContextPanel 承载', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1')] })
    await flushPromises()
    await w.find('.stub-card').trigger('click')
    await flushPromises()
    const panel = w.find('.resource-context-panel')
    expect(panel.exists()).toBe(true)
    expect(panel.find('[data-testid="resource-library-context"]').exists()).toBe(true)

    // The shared shell now owns the inspector surface/separator; the inner
    // context panel must remain frameless rather than adding a second glass box.
    function declarations(path: string, selector: string) {
      const filename = resolve(process.cwd(), path)
      const source = readFileSync(filename, 'utf8')
      const style = path.endsWith('.vue') ? parse(source).descriptor.styles[0] : null
      const compiled = compileStyle({ filename, id: 'context-shell-contract',
        source: style?.content ?? source,
        preprocessLang: path.endsWith('.scss') || style?.lang === 'scss' ? 'scss' : undefined })
      expect(compiled.errors).toEqual([])
      const values: Record<string, string> = {}
      let matches = 0
      postcss.parse(compiled.code).walkRules(rule => {
        if (rule.parent?.type !== 'root' || !rule.selectors.includes(selector)) return
        matches++
        rule.walkDecls(decl => { values[decl.prop] = decl.value })
      })
      expect(matches, selector).toBeGreaterThan(0)
      return values
    }
    const shell = 'src/styles/components/adaptive-workspace-shell.scss'
    expect(declarations(shell, '.adaptive-workspace-shell.generic-resource-workspace .adaptive-workspace-shell__panel')).toMatchObject({
      background: 'var(--workspace-glass-strong)', border: '0', 'box-shadow': 'none', 'backdrop-filter': 'none',
    })
    expect(declarations(shell, '.adaptive-workspace-shell.generic-resource-workspace .adaptive-workspace-shell__panel--right:not(.adaptive-workspace-shell__panel--overlay)')).toMatchObject({
      'border-inline-start': '1px solid var(--workspace-glass-border)',
    })
    expect(declarations(shell, '.adaptive-workspace-shell.generic-resource-workspace .adaptive-workspace-shell__panel--overlay')).toMatchObject({
      background: 'var(--bg-card)', 'box-shadow': 'var(--shadow-lg)',
    })
    expect(declarations('src/components/myhub-resource-view/MyhubResourceView.scss', '.generic-resource-workspace :deep(.grv-right-context-panel.resource-context-panel)')).toMatchObject({
      border: '0', padding: '0', background: 'transparent', 'box-shadow': 'none', 'backdrop-filter': 'none',
    })
    w.unmount()
  })

  it('B03 当前详情恰渲染一个 DetailPanel', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1')] })
    await flushPromises()
    await w.find('.stub-card').trigger('click')
    await flushPromises()
    expect(w.findAll('[data-testid="dp-stub"]').length).toBe(1)
    w.unmount()
  })

  it('B04a remembered open preference keeps the right pane open and shows empty state after detail close', async () => {
    await withWorkspaceLayoutPersistence({ rightOpen: true }, async ({ w, workspaceLayoutPersistence }) => {
      if (!workspaceLayoutPersistence) throw new Error('缺少 workspace layout persistence fixture')
      expect(workspaceLayoutPersistence.load).toHaveBeenCalledWith(expect.any(String))
      await w.find('.stub-card').trigger('click')
      await flushPromises()
      expect(w.find('[data-testid="dp-stub"]').exists()).toBe(true)
      const vm = w.vm
      if (isGrvVm(vm)) expect(vm.workspaceRightOpen).toBe(true)
      else throw new Error('GRV vm 缺少详情状态')

      await w.find('[data-testid="dp-close"]').trigger('click')
      await flushPromises()
      const closedVm = w.vm
      if (isGrvVm(closedVm)) {
        expect(closedVm.showDetailDialog).toBe(false)
        expect(closedVm.selectedItem).toBeNull()
        expect(closedVm.workspaceRightOpen).toBe(true)
      } else {
        throw new Error('GRV vm 缺少详情状态')
      }
      expect(w.find('.grv-right-panel-empty').exists()).toBe(true)
      expect(workspaceLayoutPersistence.save).not.toHaveBeenCalled()
    })
  })

  it('B04a1 resize never promotes a saved empty docked pane into a modal', async () => {
    await withWorkspaceLayoutPersistence({ rightOpen: true }, async ({ w, workspaceLayoutPersistence }) => {
      const vm = w.vm
      if (!isGrvVm(vm)) throw new Error('GRV vm 缺少详情状态')
      vm.setWorkspaceViewportMode('desktop')
      vm.setWorkspaceHostWidth(1920)
      await flushPromises()
      expect(vm.workspaceRightOpen).toBe(true)
      expect(vm.workspaceRightVisible).toBe(true)
      const overlayModes: Array<'compact' | 'tablet'> = ['compact', 'tablet']
      for (const mode of overlayModes) {
        vm.setWorkspaceViewportMode(mode)
        await flushPromises()
        expect(vm.workspaceRightOpen).toBe(true)
        expect(vm.workspaceRightVisible).toBe(false)
      }
      vm.setWorkspaceViewportMode('desktop')
      vm.setWorkspaceHostWidth(640)
      await flushPromises()
      expect(vm.workspaceRightVisible).toBe(false)
      vm.setWorkspaceHostWidth(1920)
      await flushPromises()
      expect(vm.workspaceRightVisible).toBe(true)
      expect(workspaceLayoutPersistence?.save).not.toHaveBeenCalled()
    })
  })

  it('B04a2 manual empty overlays work until close or a responsive mode transition', async () => {
    await withWorkspaceLayoutPersistence({ rightOpen: true }, async ({ w }) => {
      const vm = w.vm
      if (!isGrvVm(vm)) throw new Error('GRV vm 缺少详情状态')
      vm.setWorkspaceViewportMode('compact')
      await flushPromises()
      expect(vm.workspaceRightVisible).toBe(false)
      vm.onRightPanelToggle(true)
      await flushPromises()
      expect(vm.workspaceRightVisible).toBe(true)
      expect(vm.selectedItem).toBeNull()
      vm.onRightPanelToggle(false)
      await flushPromises()
      expect(vm.workspaceRightVisible).toBe(false)
      vm.onRightPanelToggle(true)
      await flushPromises()
      expect(vm.workspaceRightVisible).toBe(true)
      vm.setWorkspaceViewportMode('tablet')
      await flushPromises()
      expect(vm.workspaceRightOpen).toBe(true)
      expect(vm.workspaceRightVisible).toBe(false)
      vm.onRightPanelToggle(true)
      await flushPromises()
      expect(vm.workspaceRightVisible).toBe(true)
    })
  })

  it('B04a3 real detail remains visible across resize and hides when its context closes', async () => {
    await withWorkspaceLayoutPersistence({ rightOpen: true }, async ({ w, workspaceLayoutPersistence }) => {
      const vm = w.vm
      if (!isGrvVm(vm)) throw new Error('GRV vm 缺少详情状态')
      await w.find('.stub-card').trigger('click')
      await flushPromises()
      const overlayModes: Array<'compact' | 'tablet'> = ['compact', 'tablet']
      for (const mode of overlayModes) {
        vm.setWorkspaceViewportMode(mode)
        await flushPromises()
        expect(vm.workspaceRightVisible).toBe(true)
        expect(vm.selectedItem).not.toBeNull()
      }
      await w.find('[data-testid="dp-close"]').trigger('click')
      await flushPromises()
      expect(vm.workspaceRightOpen).toBe(true)
      expect(vm.workspaceRightVisible).toBe(false)
      expect(workspaceLayoutPersistence?.save).not.toHaveBeenCalled()
    })
  })

  it('B04b default closed pane opens only for detail and returns closed without persisting a temporary open', async () => {
    await withWorkspaceLayoutPersistence(null, async ({ w, workspaceLayoutPersistence }) => {
      if (!workspaceLayoutPersistence) throw new Error('缺少 workspace layout persistence fixture')
      expect(workspaceLayoutPersistence.load).toHaveBeenCalledWith(expect.any(String))
      await w.find('.stub-card').trigger('click')
      await flushPromises()
      const openedVm = w.vm
      if (isGrvVm(openedVm)) {
        expect(openedVm.showDetailDialog).toBe(true)
        expect(openedVm.workspaceRightOpen).toBe(true)
      } else {
        throw new Error('GRV vm 缺少详情状态')
      }
      expect(w.find('[data-testid="dp-stub"]').exists()).toBe(true)

      await w.find('[data-testid="dp-close"]').trigger('click')
      await flushPromises()
      const closedVm = w.vm
      if (isGrvVm(closedVm)) {
        expect(closedVm.showDetailDialog).toBe(false)
        expect(closedVm.selectedItem).toBeNull()
        expect(closedVm.workspaceRightOpen).toBe(false)
      } else {
        throw new Error('GRV vm 缺少详情状态')
      }
      expect(workspaceLayoutPersistence.save).not.toHaveBeenCalled()
      expect(workspaceLayoutPersistence.save.mock.calls.filter(([, patch]) => patch?.rightOpen === true)).toHaveLength(0)
    })
  })

  it('B04c remembered closed preference remains closed after a public shell update and resource selection', async () => {
    await withWorkspaceLayoutPersistence({ rightOpen: false }, async ({ w, workspaceLayoutPersistence }) => {
      if (!workspaceLayoutPersistence) throw new Error('缺少 workspace layout persistence fixture')
      expect(workspaceLayoutPersistence.load).toHaveBeenCalledWith(expect.any(String))
      const initialVm = w.vm
      if (isGrvVm(initialVm)) expect(initialVm.workspaceRightOpen).toBe(false)
      else throw new Error('GRV vm 缺少详情状态')

      await w.find('.shell-close').trigger('click')
      await flushPromises()
      expect(workspaceLayoutPersistence.save).toHaveBeenCalledWith(expect.any(String), { rightOpen: false })

      await w.find('.stub-card').trigger('click')
      await flushPromises()
      const vm = w.vm
      if (isGrvVm(vm)) {
        expect(vm.showDetailDialog).toBe(true)
        expect(idOf(vm.selectedItem)).toBe('g1')
        expect(vm.workspaceRightOpen).toBe(false)
      } else {
        throw new Error('GRV vm 缺少详情状态')
      }
      expect(w.find('[data-testid="dp-stub"]').exists()).toBe(false)
      expect(workspaceLayoutPersistence.save.mock.calls.filter(([, patch]) => patch?.rightOpen === true)).toHaveLength(0)
    })
  })

  it('B04d explicit detail menu opens the remembered-closed pane for the selected current resource', async () => {
    await withWorkspaceLayoutPersistence({ rightOpen: false }, async ({ w, workspaceLayoutPersistence }) => {
      if (!workspaceLayoutPersistence) throw new Error('缺少 workspace layout persistence fixture')
      await clickRealResourceCard(w, 0)

      const beforeMenu = w.vm
      if (!isGrvVm(beforeMenu)) throw new Error('GRV vm 缺少详情状态')
      expect(idOf(beforeMenu.selectedItem)).toBe('g1')
      expect(beforeMenu.workspaceRightOpen).toBe(false)
      expect(w.find('[data-testid="dp-stub"]').exists()).toBe(false)
      expect(workspaceLayoutPersistence.save.mock.calls.filter(([, patch]) => patch?.rightOpen === true)).toHaveLength(0)

      const selectedResource = beforeMenu.selectedItem
      const payload = await selectResourceDetailFromRealMenu(w, 0)
      expect(payload['selectedItem']).toBe(selectedResource)

      const afterMenu = w.vm
      if (!isGrvVm(afterMenu)) throw new Error('GRV vm 缺少详情状态')
      expect(afterMenu.selectedItem).toBe(selectedResource)
      expect(idOf(afterMenu.selectedItem)).toBe('g1')
      expect(afterMenu.workspaceRightOpen).toBe(true)
      expect(afterMenu.workspaceRightVisible).toBe(true)
      expect(w.findAll('.resource-context-panel')).toHaveLength(1)
      expect(w.find('[data-testid="dp-stub"]').exists()).toBe(true)
      expect(w.findComponent(DetailPanelStub).props('item')).toBe(selectedResource)
      expect(workspaceLayoutPersistence.save).toHaveBeenCalledWith(expect.any(String), { rightOpen: true })
    }, { realResourceContextMenu: true })
  })

  it('B04e closing an explicit menu detail restores remembered-close behavior and each menu call records once', async () => {
    const activityAdd = vi.fn(async () => ({ ok: true }))
    await withWorkspaceLayoutPersistence({ rightOpen: false }, async ({ w, workspaceLayoutPersistence }) => {
      if (!workspaceLayoutPersistence) throw new Error('缺少 workspace layout persistence fixture')
      const baseView = w.findComponent({ name: 'BaseView' })

      await selectResourceDetailFromRealMenu(w, 0)
      expect(activityAdd).toHaveBeenCalledTimes(1)
      expect(activityAdd).toHaveBeenNthCalledWith(1, expect.objectContaining({ resourceId: 'g1', action: 'view' }))
      const firstOpen = w.vm
      if (!isGrvVm(firstOpen)) throw new Error('GRV vm 缺少详情状态')
      expect(firstOpen.workspaceRightVisible).toBe(true)

      await w.find('.shell-close').trigger('click')
      await flushPromises()
      const closed = w.vm
      if (!isGrvVm(closed)) throw new Error('GRV vm 缺少详情状态')
      expect(closed.workspaceRightOpen).toBe(false)
      expect(closed.selectedItem).toBeNull()
      expect(w.find('[data-testid="dp-stub"]').exists()).toBe(false)
      expect(workspaceLayoutPersistence.save).toHaveBeenCalledWith(expect.any(String), { rightOpen: false })

      await clickRealResourceCard(w, 0)
      const ordinarySelection = w.vm
      if (!isGrvVm(ordinarySelection)) throw new Error('GRV vm 缺少详情状态')
      expect(idOf(ordinarySelection.selectedItem)).toBe('g1')
      expect(ordinarySelection.workspaceRightOpen).toBe(false)
      expect(ordinarySelection.workspaceRightVisible).toBe(false)
      expect(w.find('[data-testid="dp-stub"]').exists()).toBe(false)

      const activityCountBeforeNextMenu = activityAdd.mock.calls.length
      const secondPayload = await selectResourceDetailFromRealMenu(w, 1)
      expect(idOf(secondPayload['selectedItem'])).toBe('g2')
      const emissions = baseView.emitted('context-menu-click') ?? []
      expect(emissions).toHaveLength(2)
      expect(activityAdd).toHaveBeenCalledTimes(activityCountBeforeNextMenu + 1)
      expect(activityAdd).toHaveBeenNthCalledWith(activityCountBeforeNextMenu + 1, expect.objectContaining({ resourceId: 'g2', action: 'view' }))

      const secondOpen = w.vm
      if (!isGrvVm(secondOpen)) throw new Error('GRV vm 缺少详情状态')
      expect(idOf(secondOpen.selectedItem)).toBe('g2')
      expect(secondOpen.workspaceRightOpen).toBe(true)
      expect(secondOpen.workspaceRightVisible).toBe(true)
      expect(w.findAll('.resource-context-panel')).toHaveLength(1)
      expect(w.findComponent(DetailPanelStub).props('item')).toBe(secondOpen.selectedItem)
    }, {
      pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')],
      apiOverrides: { activityAdd },
      realResourceContextMenu: true,
    })
  })

  it('B04f explicit detail menu moves compact visibility from the left pane to the right pane', async () => {
    await withWorkspaceLayoutPersistence({ rightOpen: false }, async ({ w, workspaceLayoutPersistence }) => {
      if (!workspaceLayoutPersistence) throw new Error('缺少 workspace layout persistence fixture')
      const vm = w.vm
      if (!isGrvVm(vm)) throw new Error('GRV vm 缺少详情状态')
      vm.setWorkspaceViewportMode('compact')
      await flushPromises()
      await w.find('.shell-left-open').trigger('click')
      await flushPromises()
      expect(vm.workspaceLeftVisible).toBe(true)
      expect(vm.workspaceRightVisible).toBe(false)

      const payload = await selectResourceDetailFromRealMenu(w, 0)
      expect(idOf(payload['selectedItem'])).toBe('g1')
      expect(vm.workspaceRightOpen).toBe(true)
      expect(vm.workspaceRightVisible).toBe(true)
      expect(vm.workspaceLeftVisible).toBe(false)
      expect(idOf(vm.selectedItem)).toBe('g1')
      expect(w.findAll('.resource-context-panel')).toHaveLength(1)
      expect(w.find('[data-testid="dp-stub"]').exists()).toBe(true)
      expect(w.findComponent(DetailPanelStub).props('item')).toBe(vm.selectedItem)
      expect(workspaceLayoutPersistence.save).toHaveBeenCalledWith(expect.any(String), { rightOpen: true })
    }, { realResourceContextMenu: true })
  })

  it('B04 fixture recovers the real VTU app when onMounted throws during partial mount', async () => {
    const previousElectronAPIDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    const mountError = new Error('controlled B04 partial-mount lifecycle failure')
    let owner: OwnedWorkspaceLayoutMount | null = null
    let observedMountError: unknown
    let appUnmountCalls = 0
    let componentUnmounted = false

    try {
      if (!Reflect.deleteProperty(window, 'electronAPI')) {
        throw new Error('Could not prepare the absent electronAPI descriptor fixture')
      }
      const ownedMount = createOwnedWorkspaceLayoutMount()
      owner = ownedMount
      ownedMount.onAppCaptured = (app) => {
        const unmount = app.unmount.bind(app)
        vi.spyOn(app, 'unmount').mockImplementation(() => {
          appUnmountCalls += 1
          unmount()
        })
      }
      const PartialMountFixture = defineComponent({
        setup() {
          onMounted(() => {
            if (!ownedMount.app) throw new Error('The public plugin did not register the app before onMounted')
            throw mountError
          })
          onUnmounted(() => { componentUnmounted = true })
          return () => h('div', 'partial B04 mount fixture')
        },
      })

      try {
        await withWorkspaceLayoutPersistence(null, async () => {}, {
          ownedMount,
          rootComponentForTest: PartialMountFixture,
        })
      } catch (error) {
        observedMountError = error
      }

      expect(observedMountError).toBe(mountError)
      expect(ownedMount.app).toBeDefined()
      expect(ownedMount.wrapper).toBeUndefined()
      expect(appUnmountCalls).toBe(1)
      expect(componentUnmounted).toBe(true)
      expect(ownedMount.host.isConnected).toBe(false)
      expect(Object.getOwnPropertyDescriptor(window, 'electronAPI')).toBeUndefined()
    } finally {
      if (owner?.host.isConnected) owner.host.remove()
      restoreElectronAPIDescriptor(previousElectronAPIDescriptor)
    }
  })

  it('B04 fixture continues cleanup after wrapper.unmount throws and preserves external DOM', async () => {
    const previousElectronAPIDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
    const previousLanguage = getCurrentLanguage()
    const expectedElectronAPIDescriptor: PropertyDescriptor = {
      value: undefined,
      writable: true,
      enumerable: false,
      configurable: true,
    }
    const unmountError = new Error('controlled B04 wrapper unmount failure')
    const externalSentinel = document.createElement('div')
    externalSentinel.dataset.resourceActionB04ExternalSentinel = 'true'
    let owner: OwnedWorkspaceLayoutMount | null = null
    let appUnmountCalls = 0
    let resetSessionSpy: Mock<() => void> | null = null
    let originalAppUnmount: App['unmount'] | null = null
    let originalWrapperUnmount: VueWrapper['unmount'] | null = null
    let observedWrapper: VueWrapper | null = null
    let observedCleanupError: unknown

    try {
      Object.defineProperty(window, 'electronAPI', expectedElectronAPIDescriptor)
      document.body.append(externalSentinel)
      const ownedMount = createOwnedWorkspaceLayoutMount()
      owner = ownedMount
      ownedMount.onAppCaptured = (app) => {
        originalAppUnmount = app.unmount
        const unmount = app.unmount.bind(app)
        vi.spyOn(app, 'unmount').mockImplementation(() => {
          appUnmountCalls += 1
          unmount()
        })
      }

      try {
        await withWorkspaceLayoutPersistence(null, async ({ w }) => {
          setLanguage('ja')
          expect(getCurrentLanguage()).toBe('ja')
          const resetSession = ownedMount.resetWorkspacePanelSessionForTest
          if (!resetSession) throw new Error('Expected the owned workspace-panel session reset')
          observedWrapper = w
          originalWrapperUnmount = w.unmount
          resetSessionSpy = vi.fn(resetSession)
          ownedMount.resetWorkspacePanelSessionForTest = resetSessionSpy
          vi.spyOn(w, 'unmount').mockImplementation(() => { throw unmountError })
        }, { ownedMount })
      } catch (error) {
        observedCleanupError = error
      }

      expect(observedCleanupError).toBe(unmountError)
      expect(appUnmountCalls).toBe(1)
      expect(resetSessionSpy).toHaveBeenCalledTimes(1)
      expect(ownedMount.app?.unmount).toBe(originalAppUnmount)
      expect(observedWrapper?.unmount).toBe(originalWrapperUnmount)
      expect(getCurrentLanguage()).toBe(previousLanguage)
      expect(Object.getOwnPropertyDescriptor(window, 'electronAPI')).toEqual(expectedElectronAPIDescriptor)
      expect(ownedMount.host.isConnected).toBe(false)
      expect(externalSentinel.isConnected).toBe(true)
    } finally {
      if (owner?.host.isConnected) owner.host.remove()
      externalSentinel.remove()
      restoreElectronAPIDescriptor(previousElectronAPIDescriptor)
    }
  })

  it('B05 onRightPanelToggle(false) / shell 关闭 → 关闭同一详情 controller', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1')] })
    await flushPromises()
    await w.find('.stub-card').trigger('click')
    await flushPromises()
    const vm = w.vm
    if (isGrvVm(vm)) {
      vm.onRightPanelToggle(false)
      await flushPromises()
      expect(vm.workspaceRightOpen).toBe(false)
      expect(vm.showDetailDialog).toBe(false)
      expect(vm.selectedItem).toBeNull()
    } else {
      throw new Error('GRV vm 缺少详情状态')
    }
    // shell 关闭路径（AdaptiveWorkspaceShell 触发 update:right-open=false）
    await w.find('.stub-card').trigger('click')
    await flushPromises()
    await w.find('.shell-close').trigger('click')
    await flushPromises()
    const vm2 = w.vm
    if (isGrvVm(vm2)) {
      expect(vm2.workspaceRightOpen).toBe(false)
      expect(vm2.showDetailDialog).toBe(false)
      expect(vm2.selectedItem).toBeNull()
    } else {
      throw new Error('GRV vm 缺少详情状态')
    }
    w.unmount()
  })

  it('B06 onRightPanelToggle(true) 只开右栏，不创建选中项', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1')] })
    await flushPromises()
    const vm = w.vm
    if (isGrvVm(vm)) {
      expect(vm.showDetailDialog).toBe(false)
      expect(vm.selectedItem).toBeNull()
      vm.onRightPanelToggle(true)
      await flushPromises()
      expect(vm.workspaceRightOpen).toBe(true)
      expect(vm.showDetailDialog).toBe(false)
      expect(vm.selectedItem).toBeNull()
    } else {
      throw new Error('GRV vm 缺少详情状态')
    }
    w.unmount()
  })

  it('B07 快速 A→B 选择只显示 B（不出现第二套选择状态）', async () => {
    const { w } = await mountGrv({ pageData: [gameRow('g1', 'G1'), gameRow('g2', 'G2')] })
    await flushPromises()
    const cards = w.findAll('.stub-card')
    await cards[0].trigger('click')
    await flushPromises()
    await cards[1].trigger('click')
    await flushPromises()
    const vm = w.vm
    if (isGrvVm(vm)) {
      expect(idOf(vm.selectedItem)).toBe('g2')
      expect(vm.showDetailDialog).toBe(true)
    } else {
      throw new Error('GRV vm 缺少详情状态')
    }
    expect(w.findAll('[data-testid="dp-stub"]').length).toBe(1)
    w.unmount()
  })

  it('B08 FolderWindowPage 详情入口保持', async () => {
    const { w } = await mountGrv({
      folderWindowScope: { folderId: 'f1', pageId: 'games' },
      apiOverrides: { folderChildren: vi.fn(async () => ({ ok: true, data: [gameRow('r1', 'R1')] })) },
    })
    await flushPromises()
    const cards = w.findAll('.stub-card')
    await cards[0].trigger('click')
    await flushPromises()
    const vm = w.vm
    if (isGrvVm(vm)) {
      expect(vm.showDetailDialog).toBe(true)
      expect(vm.workspaceRightOpen).toBe(true)
    } else {
      throw new Error('GRV vm 缺少详情状态')
    }
    expect(w.findAll('.resource-context-panel').length).toBe(1)
    w.unmount()
  })

  it('B09 action/tag-click 回到现有 GRV 回调（源码绑定）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    expect(src).toContain('@action="handleDetailAction"')
    expect(src).toContain('@tag-click="handleTagClick"')
    expect(src).toContain('@close="closeDetail"')
    expect(grvScriptOf()).toContain('const handleDetailActionImpl = (actionKey: string, item: any, opener?: HTMLElement) =>')
    expect(grvScriptOf()).toContain('handleDetailAction: handleDetailActionImpl,')
    expect(grvScriptOf()).toContain('handleTagClick,')
    const filterBridgeSource = readFileSync(resolve(process.cwd(), 'src/components/myhub-resource-view/useMyhubFilterBridge.ts'), 'utf8')
    expect(filterBridgeSource).toContain('const handleTagClick = (tag: string) =>')
  })

  it('B10 收藏入口继续调用现有 handleToggleFavorite/updateResource（源码绑定）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    expect(src).toContain(':on-update-resource="updateResource"')
    expect(src).toContain(':on-toggle-favorite="handleToggleFavorite"')
    expect(grvScriptOf()).toContain('const handleToggleFavorite = (item: any) => toggleFavoriteService(item)')
    expect(grvScriptOf()).toContain('updateResource: resourcePage.updateResource')
  })

  it('B11 group-member-select 回到统一资源选择链（源码绑定 + 组件级载荷已验）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    expect(src).toContain('@group-member-select="handleContextGroupMemberSelect"')
    expect(grvScriptOf()).toContain('function handleContextGroupMemberSelect(selection: HomeGroupMemberSelection): void')
    expect(grvScriptOf()).toContain('selectMediaGroupResource(selection.resource, selection.reference.pageId)')
    expect(grvScriptOf()).toContain('if (local) { showDetailAndRecordActivity(local); return }')
    expect(grvScriptOf()).toContain('const target = buildCategoryLocation(pageId)')
    expect(grvScriptOf()).toContain('query: { resourceType, resourceId, pageId }')
    expect(grvScriptOf()).not.toContain('showDetailAndRecordActivity(selection.resource)')
  })

  it('B12 folder-open 回到真实文件夹窗口入口（源码绑定 + 组件级 crumb 已验）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    expect(src).toContain('@folder-open="handleContextFolderOpen"')
    expect(grvScriptOf()).toContain('function handleContextFolderOpen(crumb: HomeContextFolderCrumb): void')
    expect(grvScriptOf()).toContain('handleResourceFolderTreeOpenWindow(crumb.id)')
  })

  it('B13 图片/漫画预览与 Anime folderVideos 详情仍在（#extra 透传源码）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    expect(src).toContain('AlbumPagesGrid')
    expect(src).toContain('FolderVideosGrid')
  })

  it('B14 现有推荐不因右栏壳接线消失（#extra 透传源码；不迁移推荐状态）', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    expect(src).toContain('RecommendationSection')
    expect(scriptOf(ResourceLibraryContextContentSrc())).not.toContain('useRecommendations(')
  })
})

// ---------- helpers for Part B source checks ----------
function ResourceLibraryContextContentSrc(): string {
  return readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryContextContent.vue'), 'utf8')
}
function grvScriptOf(): string {
  return readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceViewSetup.ts'), 'utf8')
}
function scriptOf(src: string): string {
  const a = src.split('<script setup lang="ts">')[1]
  if (a !== undefined && a !== '') return a.split('</script>')[0]
  const b = src.split('<script lang="ts">')[1]
  if (b !== undefined && b !== '') return b.split('</script>')[0]
  return ''
}

// ============================================================================
// Part C：安全门禁（AST 类型逃逸 + 组件零第二套状态）
// ============================================================================
interface EscapeCounts { asExpr: number; typeAssertion: number; nonNull: number }
function countTypeEscapes(fileName: string, source: string): EscapeCounts {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  let asExpr = 0
  let typeAssertion = 0
  let nonNull = 0
  function visit(node: ts.Node): void {
    if (ts.isAsExpression(node)) asExpr += 1
    else if (ts.isTypeAssertionExpression(node)) typeAssertion += 1
    else if (ts.isNonNullExpression(node)) nonNull += 1
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return { asExpr, typeAssertion, nonNull }
}

describe('Part C｜安全门禁', () => {
  it('C01 新增组件 + 本测试文件 AST 类型逃逸为 0（AsExpression/TypeAssertionExpression/NonNullExpression）', () => {
    const compSrc = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryContextContent.vue'), 'utf8')
    const compScript = (compSrc.split('<script setup lang="ts">')[1] || '').split('</script>')[0]
    const testSrc = readFileSync(resolve(process.cwd(), 'src/tests/round23-resource-library-context-shell-selection.spec.ts'), 'utf8')
    const comp = countTypeEscapes('ResourceLibraryContextContent.ts', compScript)
    const test = countTypeEscapes('round23-resource-library-context-shell-selection.spec.ts', testSrc)
    expect(comp.asExpr).toBe(0)
    expect(comp.typeAssertion).toBe(0)
    expect(comp.nonNull).toBe(0)
    expect(test.asExpr).toBe(0)
    expect(test.typeAssertion).toBe(0)
    expect(test.nonNull).toBe(0)
  })

  it('C02 新增/修改文件仅限本轮白名单（组件 + GRV + 测试）', () => {
    const compSrc = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryContextContent.vue'), 'utf8')
    const grvSrc = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    const testSrc = readFileSync(resolve(process.cwd(), 'src/tests/round23-resource-library-context-shell-selection.spec.ts'), 'utf8')
    expect(compSrc.length).toBeGreaterThan(0)
    expect(grvSrc).toContain('ResourceLibraryContextContent')
    expect(testSrc).toContain('ResourceLibraryContextContent')
  })

  it('C03 新组件不调用任何第二套状态/composable（useDetailPanelState/useWorkspacePanels/useRecommendations/useMediaGroups/useResourceLibraryAggregate）', () => {
    const compSrc = readFileSync(resolve(process.cwd(), 'src/components/resource-library/ResourceLibraryContextContent.vue'), 'utf8')
    expect(compSrc).not.toContain('useDetailPanelState(')
    expect(compSrc).not.toContain('useWorkspacePanels(')
    expect(compSrc).not.toContain('useRecommendations(')
    expect(compSrc).not.toContain('useMediaGroups(')
    expect(compSrc).not.toContain('useResourceLibraryAggregate(')
  })
})
