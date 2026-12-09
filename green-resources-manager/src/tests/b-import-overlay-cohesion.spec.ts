// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick, type VNodeChild } from 'vue'
import { compileStyle, parse as parseSfc } from '@vue/compiler-sfc'
import { compile as compileSass } from 'sass'
import postcss from 'postcss'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import i18n from '../locales'
import GlobalBatchImportHost from '../components/app-shell/GlobalBatchImportHost.vue'
import BatchImportDialog from '../components/BatchImportDialog.vue'
import BatchImportConfirmStep from '../components/batch-import/BatchImportConfirmStep.vue'
import BatchImportConflictBadge from '../components/batch-import/BatchImportConflictBadge.vue'
import BatchImportConflictList from '../components/batch-import/BatchImportConflictList.vue'
import BatchImportMetadataStep from '../components/batch-import/BatchImportMetadataStep.vue'
import MediaCardCover from '../components/media-card/MediaCardCover.vue'
import BatchImportResultSummary from '../components/batch-import/BatchImportResultSummary.vue'
import BatchImportScanStep from '../components/batch-import/BatchImportScanStep.vue'
import FunButton from '../fun-ui/basic/Button/FunButton.vue'
import type { BatchImportSummary, ImportCandidate } from '../types/batch-import'

const coordinatorFixture = vi.hoisted(() => {
  const state: any = {
    phase: 'idle',
    visible: false,
    operationId: 0,
    availablePages: [],
    candidates: [],
    rootPath: '',
    loading: false,
    showSummary: false,
    summary: null,
    groupCommit: null,
    mgPageId: '',
    targetPageId: '',
    targetFolderContext: null,
    warnings: [],
    scanError: '',
    importError: '',
    sourceToken: '',
    groupDraft: null,
    groupingEnabled: false,
    groupingAvailable: false,
    groupingScanPending: false,
    draftConfirm: [],
    groupingError: '',
    smartMode: false,
    defaultCategoryIds: [],
    presentationAllowedResourceTypes: [],
    categoryLinkResult: null,
  }

  return {
    state,
    close: vi.fn(),
    openFromGlobal: vi.fn(),
    onTargetPageSelected: vi.fn(),
    confirm: vi.fn(),
    getRegisteredContext: vi.fn(() => null),
    getPresentationAllowedResourceTypes: () => state.presentationAllowedResourceTypes,
    releaseSource: vi.fn(async () => ({ ok: true })),
    openForResourcePage: vi.fn(),
  }
})

vi.mock('../composables/useBatchImportCoordinator', () => ({
  useBatchImportCoordinator: () => coordinatorFixture,
}))

const src = resolve(process.cwd(), 'src')
const paths = {
  tokens: resolve(src, 'styles/base/tokens.css'),
  abd: resolve(src, 'styles/themes/abd.css'),
  surface: resolve(src, 'styles/components/surface-material.scss'),
  overlay: resolve(src, 'styles/components/batch-import-overlay.scss'),
}

function compileScopedStyle(file: string, component: unknown): { css: string; scopeId: string } {
  const filename = resolve(src, file)
  const source = readFileSync(filename, 'utf8')
  const parsed = parseSfc(source, { filename })
  if (parsed.errors.length > 0) throw parsed.errors[0]

  const style = parsed.descriptor.styles.find((candidate) => candidate.scoped)
  if (!style) throw new Error(`${file} has no scoped style block`)
  const scopeId = Reflect.get(component as object, '__scopeId')
  if (typeof scopeId !== 'string') throw new Error(`${file} has no Vue scope id`)

  const compiled = compileStyle({
    filename,
    id: scopeId,
    source: style.content,
    scoped: true,
    ...(style.lang === 'scss' ? { preprocessLang: 'scss' as const } : {}),
  })
  if (compiled.errors.length > 0) throw compiled.errors[0]
  postcss.parse(compiled.code, { from: filename })
  return { css: compiled.code, scopeId }
}

const sharedCss = compileSass(paths.overlay, { style: 'expanded' }).css
const surfaceCss = compileSass(paths.surface, { style: 'expanded' }).css
const compiledSurfaceRules = postcss.parse(surfaceCss, { from: paths.surface })
const scopedStyles = [
  compileScopedStyle('components/BatchImportDialog.vue', BatchImportDialog),
  compileScopedStyle('components/batch-import/BatchImportConfirmStep.vue', BatchImportConfirmStep),
  compileScopedStyle('components/batch-import/BatchImportConflictBadge.vue', BatchImportConflictBadge),
  compileScopedStyle('components/batch-import/BatchImportConflictList.vue', BatchImportConflictList),
  compileScopedStyle('components/batch-import/BatchImportMetadataStep.vue', BatchImportMetadataStep),
  compileScopedStyle('components/batch-import/BatchImportResultSummary.vue', BatchImportResultSummary),
  compileScopedStyle('components/batch-import/BatchImportScanStep.vue', BatchImportScanStep),
  compileScopedStyle('components/common/AppButton.vue', FunButton),
]

const themeAttributes = ['data-theme', 'data-color-scheme', 'data-surface-material'] as const
let previousThemeAttributes: Record<(typeof themeAttributes)[number], string | null>
const injectedStyles: HTMLStyleElement[] = []
const mounted: Array<{ wrapper: { unmount: () => void }; host: HTMLElement }> = []

function resetCoordinator(phase = 'idle'): void {
  Object.assign(coordinatorFixture.state, {
    phase,
    visible: phase !== 'idle',
    operationId: 0,
    availablePages: [],
    candidates: [],
    rootPath: '',
    loading: false,
    showSummary: false,
    summary: null,
    groupCommit: null,
    mgPageId: '',
    targetPageId: '',
    targetFolderContext: null,
    warnings: [],
    scanError: '',
    importError: '',
    sourceToken: '',
    groupDraft: null,
    groupingEnabled: false,
    groupingAvailable: false,
    groupingScanPending: false,
    draftConfirm: [],
    groupingError: '',
    smartMode: false,
    defaultCategoryIds: [],
    presentationAllowedResourceTypes: [],
    categoryLinkResult: null,
  })
  coordinatorFixture.close.mockClear()
  coordinatorFixture.openFromGlobal.mockClear()
  coordinatorFixture.onTargetPageSelected.mockClear()
  coordinatorFixture.confirm.mockClear()
  coordinatorFixture.getRegisteredContext.mockClear()
  coordinatorFixture.releaseSource.mockClear()
  coordinatorFixture.openForResourcePage.mockClear()
}

function setTheme(theme: 'a' | 'b' | 'd', scheme: 'light' | 'dark', material: 'ordinary' | 'frosted'): void {
  document.documentElement.setAttribute('data-theme', theme)
  document.documentElement.setAttribute('data-color-scheme', scheme)
  document.documentElement.setAttribute('data-surface-material', material)
}

function injectStyle(name: string, css: string): void {
  const style = document.createElement('style')
  style.dataset.bImportOverlayFixture = name
  style.textContent = css
  document.head.append(style)
  injectedStyles.push(style)
}

function mountTracked(component: unknown, props: Record<string, unknown> = {}, global: Record<string, unknown> = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const wrapper = mount(component as any, {
    attachTo: host,
    props,
    global: { plugins: [i18n], ...global },
  })
  mounted.push({ wrapper, host })
  return wrapper
}

function overlaySurface(renderChild: () => VNodeChild) {
  return defineComponent({
    name: 'BatchImportOverlayStyleFixture',
    setup() {
      return () => h('div', { class: 'batch-import-overlay' }, [
        h('div', { class: 'batch-import-content' }, [renderChild()]),
      ])
    },
  })
}

const candidate = {
  absolutePath: 'C:\\owned-import-overlay\\game.exe',
  relativePath: 'game.exe',
  kind: 'file',
  name: 'game.exe',
  extension: '.exe',
  suggestedResourceType: 'game',
  warning: { code: 'FIXTURE_READ_WARNING', message: '合成读取告警' },
} satisfies ImportCandidate

function resolveColorToken(token: string, property: 'color' | 'background-color' = 'background-color'): string {
  const probe = document.createElement('span')
  probe.style.setProperty(property, `var(${token})`)
  document.body.append(probe)
  const value = getComputedStyle(probe).getPropertyValue(property).trim()
  probe.remove()
  return value
}

function expectTokenColor(element: Element, property: 'color' | 'background-color', token: string): void {
  const expected = resolveColorToken(token, property)
  expect(expected, `${token} should resolve for ${property}`).not.toBe('')
  expect(getComputedStyle(element).getPropertyValue(property).trim()).toBe(expected)
}

function isTransparent(value: string): boolean {
  return /^(transparent|rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(?:\.0+)?\s*\))$/i.test(value.trim())
}

function findRule(root: postcss.Root, predicate: (selector: string) => boolean): postcss.Rule | undefined {
  let found: postcss.Rule | undefined
  root.walkRules((rule) => {
    if (!found && rule.selectors.some(predicate)) found = rule
  })
  return found
}

function declaration(rule: postcss.Rule | undefined, property: string): string | undefined {
  let found: string | undefined
  rule?.walkDecls(property, (decl) => { found = decl.value.trim() })
  return found
}

function isBThemeSelector(selector: string): boolean {
  return /data-theme\s*=\s*["']?b["']?/.test(selector)
}

beforeEach(() => {
  previousThemeAttributes = Object.fromEntries(
    themeAttributes.map((name) => [name, document.documentElement.getAttribute(name)]),
  ) as Record<(typeof themeAttributes)[number], string | null>
  resetCoordinator()
  setTheme('b', 'light', 'ordinary')

  // Mirror the production import order, then deliberately place compiled scoped
  // component styles last to exercise their real cascade against the B rules.
  injectStyle('tokens', readFileSync(paths.tokens, 'utf8'))
  injectStyle('abd-theme', readFileSync(paths.abd, 'utf8'))
  injectStyle('surface-material', surfaceCss)
  injectStyle('shared-overlay', sharedCss)
  scopedStyles.forEach((style, index) => injectStyle(`scoped-${index}`, style.css))
})

afterEach(() => {
  for (const entry of mounted.splice(0).reverse()) {
    entry.wrapper.unmount()
    entry.host.remove()
  }
  for (const style of injectedStyles.splice(0)) style.remove()

  for (const name of themeAttributes) {
    const value = previousThemeAttributes[name]
    if (value === null) document.documentElement.removeAttribute(name)
    else document.documentElement.setAttribute(name, value)
  }
  resetCoordinator()
})

describe('B 批量导入覆盖层材质与步骤一致性', () => {
  it('真实目标选择宿主与导入对话框共用尺寸/滚动，关闭图标可访问且原按钮状态保持', async () => {
    resetCoordinator('selecting-target')
    coordinatorFixture.state.availablePages = [{ id: 'game', name: '游戏', icon: 'game', resourceTypes: ['game'] }]
    const targetHost = mountTracked(GlobalBatchImportHost, {
      pages: [{ id: 'game', name: '游戏', icon: 'game', type: 'game' }],
      registryCategories: null,
      navigateTo: vi.fn(),
    })
    await nextTick()

    const targetOverlay = targetHost.get('.batch-import-overlay').element
    const targetContent = targetHost.get('.batch-import-content').element
    const targetItem = targetHost.get('.target-page-item').element
    const targetProgress = targetHost.get('.batch-import__workflow-steps')
    expect(targetOverlay).toBeTruthy()
    expect(targetContent.classList.contains('batch-import-content--workbench')).toBe(false)
    expect(targetProgress.element.parentElement).toBe(targetContent)
    expect(targetHost.get('.batch-import__body').element.contains(targetProgress.element)).toBe(false)
    expect(targetHost.findAll('.batch-import__workflow-step').map((step) => step.attributes('data-status')))
      .toEqual(['active', 'pending', 'pending', 'pending', 'pending'])
    expect(getComputedStyle(targetContent).backgroundColor).toBe(resolveColorToken('--bg-popover'))
    expect(getComputedStyle(targetHost.get('.batch-import__body').element).overflowY).toBe('auto')
    expect(getComputedStyle(targetHost.get('.target-page-list').element).overflowY).toBe('auto')
    expect(getComputedStyle(targetItem).minHeight).toBe('44px')

    coordinatorFixture.state.phase = 'idle'
    const dialog = mountTracked(BatchImportDialog, {
      visible: true,
      candidates: [candidate],
      rootPath: 'C:\\owned-import-overlay',
      loading: false,
      showSummary: false,
      summary: null,
    })
    await nextTick()

    const content = dialog.get('.batch-import-content').element
    const close = dialog.get('.batch-import__close-btn')
    const icon = close.get('svg.app-icon')
    expect(dialog.find('.batch-import__file-item').exists()).toBe(true)
    expect(content.classList.contains('batch-import-content--workbench')).toBe(true)
    expect(dialog.get('.batch-import__step-badge-index').text()).toBe('3')
    expect(dialog.findAll('.batch-import__workflow-step').map((step) => step.attributes('data-status')))
      .toEqual(['completed', 'completed', 'active', 'pending', 'pending'])
    expect(dialog.get('.batch-import__workbench-source').text()).toBe('owned-import-overlay')
    expect(dialog.text()).not.toContain('C:\\owned-import-overlay')
    expect(getComputedStyle(content).backgroundColor).toBe(resolveColorToken('--bg-popover'))
    expect(getComputedStyle(dialog.get('.batch-import__body').element).overflowY).toBe('auto')
    expect(close.attributes('title')).toBeTruthy()
    expect(close.attributes('aria-label')).toBe(close.attributes('title'))
    expect(close.element.hasAttribute('disabled')).toBe(false)
    expect(icon.attributes('data-icon-key')).toBe('close')
    expect(icon.attributes('aria-hidden')).toBe('true')
    expect(icon.attributes('width')).toBe('16')
    expect(icon.attributes('height')).toBe('16')
  })

  it('候选、扫描错误、提交中和结果步骤保留工作台尺寸与真实进度', async () => {
    const sharedRules = postcss.parse(sharedCss, { from: paths.overlay })
    const baseShell = findRule(sharedRules, (selector) => selector === '.batch-import-content')
    const workbenchShell = findRule(
      sharedRules,
      (selector) => selector === '.batch-import-content.batch-import-content--workbench',
    )
    expect(declaration(baseShell, 'width')).toBe('min(92vw, 680px)')
    expect(declaration(baseShell, 'max-height')).toBe('min(85vh, 720px)')
    expect(declaration(workbenchShell, 'width')).toBe('min(92vw, 1060px)')
    expect(declaration(workbenchShell, 'max-height')).toBe('min(88vh, 820px)')
    expect(declaration(
      findRule(sharedRules, (selector) => selector === '.batch-import-content--workbench .batch-import__file-item'),
      'min-height',
    )).toBe('84px')
    const candidateFilenameRule = findRule(
      sharedRules,
      (selector) => selector === '.batch-import__candidate-heading .batch-import__filename',
    )
    expect(declaration(candidateFilenameRule, 'line-height')).toBe('1.2')
    expect(declaration(candidateFilenameRule, 'max-height')).toBe('2.4em')

    let hasSingleColumnWorkbench = false
    sharedRules.walkAtRules('media', (atRule) => {
      if (atRule.params.trim() !== '(width < 860px)') return
      atRule.walkRules((rule) => {
        if (rule.selectors.includes('.batch-import__workbench-grid')) {
          hasSingleColumnWorkbench = rule.nodes?.some((node) =>
            node.type === 'decl' && node.prop === 'grid-template-columns' && node.value.trim() === 'minmax(0, 1fr)',
          ) || false
        }
      })
    })
    expect(hasSingleColumnWorkbench).toBe(true)

    resetCoordinator('selecting-candidates')
    coordinatorFixture.state.scanError = '合成扫描失败'
    const scanError = mountTracked(BatchImportDialog, { visible: true })
    await nextTick()
    expect(scanError.get('.batch-import-content').classes()).toContain('batch-import-content--workbench')
    expect(scanError.findAll('.batch-import__workflow-step').map((step) => step.attributes('data-status')))
      .toEqual(['completed', 'completed', 'active', 'pending', 'pending'])

    resetCoordinator('importing')
    const importing = mountTracked(BatchImportDialog, { visible: true })
    await nextTick()
    expect(importing.get('.batch-import-content').classes()).toContain('batch-import-content--workbench')
    expect(importing.get('.batch-import__step-badge-index').text()).toBe('5')
    expect(importing.findAll('.batch-import__workflow-step').map((step) => step.attributes('data-status')))
      .toEqual(['completed', 'completed', 'completed', 'completed', 'active'])

    resetCoordinator('summary')
    coordinatorFixture.state.summary = {
      total: 0, succeeded: 0, duplicate: 0, skipped: 0, failed: 0, items: [],
    }
    const result = mountTracked(BatchImportDialog, { visible: true })
    await nextTick()
    expect(result.get('.batch-import-content').classes()).toContain('batch-import-content--workbench')
    expect(result.findAll('.batch-import__workflow-step').map((step) => step.attributes('data-status')))
      .toEqual(['completed', 'completed', 'completed', 'completed', 'completed'])
  })

  it('中心冲突面板统计整批候选，包含默认未选中的数据库重复项', async () => {
    const duplicateCandidate = {
      absolutePath: 'C:\\owned-import-overlay\\already-installed.exe',
      relativePath: 'already-installed.exe',
      kind: 'file',
      name: 'already-installed.exe',
      extension: '.exe',
      suggestedResourceType: 'game',
      duplicateInDB: true,
    } satisfies ImportCandidate

    resetCoordinator('selecting-candidates')
    coordinatorFixture.state.targetPageId = 'games'
    coordinatorFixture.state.availablePages = [{ id: 'games', name: '游戏', icon: 'game', resourceTypes: ['Game'] }]
    coordinatorFixture.state.candidates = [duplicateCandidate]
    coordinatorFixture.state.sourceToken = 'owned-active-source-token'
    const dialog = mountTracked(BatchImportDialog, { visible: true })
    await nextTick()

    expect(dialog.get('.batch-import__count-selected').text()).toContain('0')
    const conflictCounts = dialog.findAll('.batch-import__workbench-conflict-counts dd')
    expect(conflictCounts.map((count) => count.text())).toEqual(['1', '0', '0'])
    const selectedCounts = dialog.findAll('.batch-import__workbench-summary-counts dd')
    expect(selectedCounts.map((count) => count.text())).toEqual(['0', '0', '0', '0'])
  })

  it('预览只接收当前扫描会话的安全视觉候选，并沿用固定目标类型', async () => {
    const previewCandidate = {
      absolutePath: 'C:\\owned-import-overlay\\cover.png',
      relativePath: 'cover.png',
      kind: 'file',
      name: 'cover.png',
      extension: '.png',
      suggestedResourceType: 'novel',
    } satisfies ImportCandidate

    resetCoordinator('selecting-candidates')
    coordinatorFixture.state.operationId = 7
    coordinatorFixture.state.rootPath = 'C:\\owned-import-overlay'
    coordinatorFixture.state.targetPageId = 'single-image'
    coordinatorFixture.state.availablePages = [{ id: 'single-image', name: '单图', icon: 'image', resourceTypes: ['SingleImage'] }]
    coordinatorFixture.state.candidates = [previewCandidate]
    coordinatorFixture.state.sourceToken = ''
    const withoutSource = mountTracked(BatchImportDialog, { visible: true })
    await nextTick()
    const withheldPreview = withoutSource.getComponent(MediaCardCover)
    expect(withheldPreview.props('resourcePath')).toBe('')
    expect(withheldPreview.props('autoPreviewEnabled')).toBe(false)

    resetCoordinator('selecting-candidates')
    coordinatorFixture.state.operationId = 8
    coordinatorFixture.state.rootPath = 'C:\\owned-import-overlay'
    coordinatorFixture.state.targetPageId = 'images'
    coordinatorFixture.state.availablePages = [{ id: 'images', name: '图片', icon: 'image', resourceTypes: ['Manga'] }]
    coordinatorFixture.state.candidates = [previewCandidate]
    coordinatorFixture.state.sourceToken = 'owned-active-source-token'
    const mismatchPreview = mountTracked(BatchImportDialog, { visible: true })
    await nextTick()
    const suppressedPreview = mismatchPreview.getComponent(MediaCardCover)
    expect(suppressedPreview.props('resourcePath')).toBe('')
    expect(suppressedPreview.props('autoPreviewEnabled')).toBe(false)
    expect(mismatchPreview.get('.batch-import__conflict-badge').attributes('aria-label'))
      .toBe(i18n.global.t('common.batchImport.typeMismatch'))

    resetCoordinator('selecting-candidates')
    coordinatorFixture.state.operationId = 9
    coordinatorFixture.state.rootPath = 'C:\\owned-import-overlay'
    coordinatorFixture.state.targetPageId = 'single-image'
    coordinatorFixture.state.availablePages = [{ id: 'single-image', name: '单图', icon: 'image', resourceTypes: ['SingleImage'] }]
    coordinatorFixture.state.candidates = [previewCandidate]
    coordinatorFixture.state.sourceToken = 'owned-active-source-token'
    const activePreview = mountTracked(BatchImportDialog, { visible: true })
    await nextTick()
    const admittedPreview = activePreview.getComponent(MediaCardCover)
    expect(admittedPreview.props('resourcePath')).toBe(previewCandidate.absolutePath)
    expect(admittedPreview.props('resourceType')).toBe('single-image')
    expect(admittedPreview.props('autoPreviewEnabled')).toBe(true)
    expect(activePreview.get('.batch-import__resource-type').text())
      .toBe(i18n.global.t('categories.types.singleImage'))
    expect(activePreview.text()).not.toContain('C:\\owned-import-overlay')
  })

  it('B light/dark 的 ordinary 与 frosted 都命中两个真实外壳和编译后的步骤 scoped CSS', async () => {
    resetCoordinator('selecting-target')
    coordinatorFixture.state.availablePages = [{ id: 'game', name: '游戏', icon: 'game', resourceTypes: ['game'] }]
    const targetHost = mountTracked(GlobalBatchImportHost, {
      pages: [{ id: 'game', name: '游戏', icon: 'game', type: 'game' }],
      registryCategories: null,
      navigateTo: vi.fn(),
    })
    await nextTick()

    coordinatorFixture.state.phase = 'idle'
    const dialog = mountTracked(BatchImportDialog, {
      visible: true,
      candidates: [candidate],
      rootPath: 'C:\\owned-import-overlay',
      loading: false,
      showSummary: false,
      summary: null,
    })
    await nextTick()

    const targetContent = targetHost.get('.batch-import-content').element
    const dialogContent = dialog.get('.batch-import-content').element
    const primary = dialog.get('.batch-import__button--confirm').element
    const secondary = dialog.get('.batch-import__button--cancel').element
    const surfaces = [targetContent, dialogContent]
    const sharedRules = postcss.parse(sharedCss, { from: paths.overlay })
    const frostedPanelRule = findRule(
      sharedRules,
      (selector) => selector.includes('data-theme') && selector.includes('data-surface-material')
        && selector.includes('frosted') && selector.includes('.batch-import-content'),
    )
    expect(declaration(frostedPanelRule, 'background')).toBe('var(--surface-popover-background, var(--bg-popover))')
    expect(declaration(frostedPanelRule, 'backdrop-filter')).toBe('var(--surface-sheet-filter, none)')

    for (const scheme of ['light', 'dark'] as const) {
      for (const material of ['ordinary', 'frosted'] as const) {
        setTheme('b', scheme, material)
        if (material === 'ordinary') {
          for (const surface of surfaces) expectTokenColor(surface, 'background-color', '--bg-popover')
        } else {
          const schemeSelector = frostedPanelRule?.selectors.find((selector) =>
            new RegExp(`data-color-scheme\\s*=\\s*["']?${scheme}["']?`).test(selector),
          )
          expect(schemeSelector).toBeDefined()
          for (const surface of surfaces) expect(surface.matches(schemeSelector!)).toBe(true)
        }
        expectTokenColor(primary, 'background-color', '--color-primary')
        expectTokenColor(primary, 'color', '--action-primary-fg')
        expectTokenColor(secondary, 'color', '--action-secondary-fg')
      }
    }

    const secondaryAction = findRule(
      sharedRules,
      (selector) => isBThemeSelector(selector)
        && selector.includes('.batch-import__button--cancel')
        && !selector.includes(':hover'),
    )
    expect(declaration(secondaryAction, 'background')).toBe('var(--action-secondary-bg)')
    expect(declaration(secondaryAction, 'border-color')).toBe('var(--action-secondary-border)')
    const primaryHover = findRule(
      sharedRules,
      (selector) => isBThemeSelector(selector)
        && selector.includes('.batch-import__button--confirm:hover:not(:disabled)'),
    )
    expect(declaration(primaryHover, 'transform')).toBe('none')
    expect(declaration(primaryHover, 'box-shadow')).toBe('none')
    expect(sharedCss).not.toMatch(/!\s*important/i)
  })

  it('确认/元数据/结果/扫描步骤压平冗余计数盒，同时保留 Tag、告警和失败语义底', async () => {
    const confirmation = mountTracked(overlaySurface(() => h(BatchImportConfirmStep, {
      targetName: '游戏', sourceType: 'game', selectedCount: 1, importable: 1,
      duplicate: 0, skipped: 0, conflict: 0, finalTags: ['owned'], groupCount: 0,
      memberCount: 0, rootPath: 'C:\\owned-import-overlay',
    })))
    const metadata = mountTracked(overlaySurface(() => h(BatchImportMetadataStep, {
      candidates: [candidate], descriptor: undefined, tags: ['owned'],
      targetName: '游戏', rootPath: 'C:\\owned-import-overlay',
    })))
    const conflicts = mountTracked(overlaySurface(() => h(BatchImportConflictList, {
      candidates: [candidate], descriptor: undefined,
      selectedSet: new Set([candidate.absolutePath]), searchText: '', groupByFolder: false,
      warnings: [{ code: 'FIXTURE_READ_WARNING', message: '合成读取告警', path: 'C:\\owned-import-overlay\\blocked' }],
    })))
    const result = mountTracked(overlaySurface(() => h(BatchImportResultSummary, {
      summary: {
        total: 1, succeeded: 0, duplicate: 0, skipped: 0, failed: 1,
        items: [{ absolutePath: 'C:\\owned-import-overlay\\failed.exe', status: 'failed', reason: 'FIXTURE_FAILURE' }],
      },
      groupCommit: { ok: false, code: 'FIXTURE_GROUP_FAILURE', message: '合成分组失败', failures: [{ candidateId: 'game.exe', code: 'FIXTURE_FAILURE' }] },
      localizeReason: () => '合成失败',
    })))
    const groupedResult = mountTracked(overlaySurface(() => h(BatchImportResultSummary, {
      summary: { total: 1, succeeded: 1, duplicate: 0, skipped: 0, failed: 0, items: [] } satisfies BatchImportSummary,
      groupCommit: {
        ok: true,
        data: {
          createdGroupIds: ['owned-group'], createdCompanionCount: 1,
          referencedExistingCount: 0, skippedMembers: [], failedMembers: [],
        },
      },
      localizeReason: () => '合成失败',
    })))
    const scan = mountTracked(overlaySurface(() => h(BatchImportScanStep, {
      targetName: '游戏', rootPath: '', foundCount: 0, scanError: '合成扫描失败', retrying: false,
    })))
    await nextTick()

    const confirmGrid = confirmation.get('.batch-import-confirm__grid').element
    const confirmCount = confirmation.get('.batch-import-confirm__count').element
    const resultCount = result.get('.batch-import-result__item').element
    const resultGroupCount = groupedResult.get('.batch-import-result__group-item').element
    const tagWrap = metadata.get('.batch-import__tags-input-wrap').element
    const tagChip = metadata.get('.batch-import__tag-chip').element
    const tagRemove = metadata.get('.batch-import__tag-remove').element
    const warning = conflicts.find('.batch-import__warnings')
    const conflictBadge = metadata.find('.batch-import__conflict-badge')
    const groupFailure = result.get('.batch-import-result__group-failed').element
    const scanFailure = scan.get('.batch-import-scan__error').element

    expect(getComputedStyle(confirmGrid).borderTopWidth).toBe('0px')
    expect(getComputedStyle(confirmCount).backgroundColor).toMatch(/transparent|rgba\(0, 0, 0, 0\)/)
    expect(getComputedStyle(confirmCount).borderTopWidth).toBe('0px')
    expect(getComputedStyle(resultCount).backgroundColor).toMatch(/transparent|rgba\(0, 0, 0, 0\)/)
    expect(getComputedStyle(resultCount).borderTopWidth).toBe('0px')
    expect(getComputedStyle(resultGroupCount).backgroundColor).toMatch(/transparent|rgba\(0, 0, 0, 0\)/)

    expect(metadata.get('.batch-import-metadata__list').find('.batch-import-metadata__item').exists()).toBe(true)
    expect(tagWrap.querySelector('.batch-import__tag-input')).toBeTruthy()
    expect(isTransparent(getComputedStyle(tagWrap).backgroundColor)).toBe(false)
    const sharedRules = postcss.parse(sharedCss, { from: paths.overlay })
    const tagRemoveRule = findRule(
      sharedRules,
      (selector) => isBThemeSelector(selector) && selector.includes('.batch-import__tag-remove'),
    )
    expect(declaration(tagRemoveRule, 'color')).toBe('inherit')
    expect(getComputedStyle(tagRemove).color).toBe('inherit')
    expectTokenColor(tagChip, 'color', '--action-accent-fg')
    expect(warning.exists()).toBe(true)
    expect(isTransparent(getComputedStyle(warning.element).backgroundColor)).toBe(false)
    expect(conflictBadge.exists()).toBe(true)
    expect(isTransparent(getComputedStyle(conflictBadge.element).backgroundColor)).toBe(false)
    expect(isTransparent(getComputedStyle(groupFailure).backgroundColor)).toBe(false)
    expect(isTransparent(getComputedStyle(scanFailure).backgroundColor)).toBe(false)
  })

  it('A/D 负控不命中 B 规则，玻璃材质保留 surface-material 的实色能力回退', async () => {
    resetCoordinator('selecting-target')
    coordinatorFixture.state.availablePages = [{ id: 'game', name: '游戏', icon: 'game', resourceTypes: ['game'] }]
    const targetHost = mountTracked(GlobalBatchImportHost, {
      pages: [{ id: 'game', name: '游戏', icon: 'game', type: 'game' }],
      registryCategories: null,
      navigateTo: vi.fn(),
    })
    await nextTick()

    coordinatorFixture.state.phase = 'idle'
    const confirmation = mountTracked(overlaySurface(() => h(BatchImportConfirmStep, {
      targetName: '游戏', sourceType: 'game', selectedCount: 1, importable: 1,
      duplicate: 0, skipped: 0, conflict: 0, finalTags: [], groupCount: 0,
      memberCount: 0, rootPath: '',
    })))

    for (const context of [
      { theme: 'a' as const, scheme: 'light' as const },
      { theme: 'd' as const, scheme: 'dark' as const },
    ]) {
      setTheme(context.theme, context.scheme, 'ordinary')
      const targetContent = targetHost.get('.batch-import-content').element
      const targetItem = targetHost.get('.target-page-item').element
      const confirmCount = confirmation.get('.batch-import-confirm__count').element
      expect(getComputedStyle(targetContent).backgroundColor).not.toBe(resolveColorToken('--bg-popover'))
      expect(getComputedStyle(targetItem).borderRadius).toBe('8px')
      expect(getComputedStyle(confirmCount).borderTopWidth).toBe('1px')
      expect(isTransparent(getComputedStyle(confirmCount).backgroundColor)).toBe(false)
    }

    const fallbackRule = compiledSurfaceRules.nodes?.find(
      (node): node is postcss.Rule => node.type === 'rule' && node.selector === ':root[data-surface-material]',
    )
    expect(declaration(fallbackRule, '--surface-popover-background')).toBe('var(--bg-popover)')
    expect(declaration(fallbackRule, '--surface-sheet-filter')).toBe('none')
    const frostedAssignment = findRule(
      compiledSurfaceRules,
      (selector) => selector.includes('data-surface-material') && selector.includes('frosted'),
    )
    expect(frostedAssignment).toBeDefined()
    let hasCapabilityGuard = false
    let ancestor: postcss.Container | undefined = frostedAssignment?.parent as postcss.Container | undefined
    while (ancestor && ancestor.type !== 'root') {
      if (ancestor.type === 'atrule') {
        const atRule = ancestor as postcss.AtRule
        if (atRule.name === 'supports') hasCapabilityGuard = true
      }
      ancestor = ancestor.parent as postcss.Container | undefined
    }
    expect(hasCapabilityGuard).toBe(true)
  })
})
