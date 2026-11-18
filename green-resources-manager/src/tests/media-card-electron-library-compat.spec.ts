import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import postcss, { type Rule } from 'postcss'
import i18n, { setLanguage } from '../locales'
import MediaCard from '../components/MediaCard.vue'
import FunCard from '../fun-ui/data-display/Card/FunCard.vue'
import FunTag from '../fun-ui/basic/Tag/FunTag.vue'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'
import { getGameScreenshotFolderPath } from '../composables/game/useGameScreenshot'

vi.mock('../composables/game/useGameScreenshot', () => ({
  getGameScreenshotFolderPath: vi.fn(),
}))

type ResourceItem = Record<string, unknown>

const mediaCardPath = resolve(process.cwd(), 'src/components/MediaCard.vue')
const mediaCardScopeId = 'media-card-cascade-r2'
const mediaCardScopeAttribute = '[data-v-media-card-cascade-r2]'

function compileMediaCardRules(): Rule[] {
  const source = readFileSync(mediaCardPath, 'utf8')
  const parsed = parse(source, { filename: mediaCardPath })
  expect(parsed.errors).toEqual([])

  const style = parsed.descriptor.styles[0]
  if (!style) throw new Error('MediaCard SFC must contain its production style block')
  if (style.lang !== 'scss') throw new Error('MediaCard production style must remain SCSS')

  const compiled = compileStyle({
    filename: mediaCardPath,
    id: mediaCardScopeId,
    source: style.content,
    scoped: style.scoped,
    preprocessLang: style.lang,
  })
  expect(compiled.errors).toEqual([])
  return postcss.parse(compiled.code).nodes.filter((node): node is Rule => node.type === 'rule')
}

function findCompiledSelector(rules: Rule[], selector: string): { rule: Rule; selector: string } {
  const matches = rules.flatMap(rule => rule.selector.split(',')
    .map(item => item.trim())
    .filter(item => stripMediaCardScopeAttribute(item) === selector)
    .map(item => ({ rule, selector: item })))
  expect(matches, 'compiled scoped SFC selector: ' + selector).toHaveLength(1)
  return matches[0]!
}

function hasCompiledSelector(rules: Rule[], selector: string): boolean {
  return rules.some(rule => rule.selector.split(',')
    .some(item => stripMediaCardScopeAttribute(item.trim()) === selector))
}

function declaration(rule: Rule, property: string): { value: string; important: boolean } {
  const declarations: Array<{ value: string; important: boolean }> = []
  rule.walkDecls(property, decl => {
    declarations.push({ value: decl.value, important: decl.important })
  })
  expect(declarations, rule.selector + ' ' + property).toHaveLength(1)
  return declarations[0]!
}

function stripMediaCardScopeAttribute(selector: string): string {
  return selector.split(mediaCardScopeAttribute).join('')
}

function specificity(selector: string): [number, number, number] {
  const ids = selector.match(/#[\w-]+/g)?.length ?? 0
  const classes = selector.match(/\.[\w-]+/g)?.length ?? 0
  const attributes = selector.match(/\[[^\]]+\]/g)?.length ?? 0
  const pseudoClasses = selector.match(/:(?!:)[\w-]+/g)?.length ?? 0
  return [ids, classes + attributes + pseudoClasses, 0]
}

function compareSpecificity(left: string, right: string): number {
  const leftSpecificity = specificity(left)
  const rightSpecificity = specificity(right)
  for (let index = 0; index < leftSpecificity.length; index += 1) {
    if (leftSpecificity[index] !== rightSpecificity[index]) {
      return leftSpecificity[index]! - rightSpecificity[index]!
    }
  }
  return 0
}

function cascadeWinner(rules: Rule[], selectors: string[]): { rule: Rule; selector: string } {
  const candidates = selectors.map(selector => findCompiledSelector(rules, selector))
  return candidates.reduce((winner, candidate) => {
    const specificityDifference = compareSpecificity(candidate.selector, winner.selector)
    if (specificityDifference > 0
      || (specificityDifference === 0 && rules.indexOf(candidate.rule) > rules.indexOf(winner.rule))) {
      return candidate
    }
    return winner
  })
}

function modeSelector(mode: 'resource-library' | 'aggregate-readonly'): string {
  return mode === 'resource-library'
    ? '.media-card--resource-library .media-image img'
    : '.media-card--aggregate-readonly .media-image img'
}

function imageModeSelector(mode: 'resource-library' | 'aggregate-readonly'): string {
  return mode === 'resource-library'
    ? '.media-card--resource-library[data-type=image] .media-image img'
    : '.media-card--aggregate-readonly[data-type=image] .media-image img'
}

function defaultCoverSelector(mode: 'resource-library' | 'aggregate-readonly'): string {
  return mode === 'resource-library'
    ? '.media-card[data-type].media-card--resource-library .media-image.media-image--default-cover img'
    : '.media-card[data-type].media-card--aggregate-readonly .media-image.media-image--default-cover img'
}

const CARD_CONFIG = {
  title: 'name',
  subtitle: 'subtitleField',
  extra: 'extraField',
  tags: 'tags',
  maxTags: 4,
  showExeIcon: true,
  badge: { field: 'badgeValue' },
}

const mounted: VueWrapper[] = []

function makeItem(extra: Record<string, unknown> = {}): ResourceItem {
  const item: ResourceItem = {
    id: 'electron-card-compat-fixture',
    name: 'Electron compatibility card',
    resourceType: 'game',
    coverPath: 'file:///owned-fixture-cover.png',
    resourcePath: '',
    tags: ['Original Tag', 'Second Tag'],
    fileExists: true,
    isArchive: false,
    isFavorite: false,
    subtitleField: 'Legacy subtitle stays visible',
    extraField: 'Legacy extra stays visible',
    description: 'Legacy description stays visible',
    badgeValue: 'Legacy badge',
    ...extra,
  }
  class SyntheticResource {
    static getCardDisplayConfig() {
      return CARD_CONFIG
    }
  }
  Object.setPrototypeOf(item, SyntheticResource.prototype)
  return item
}

function mountCard(props: Record<string, unknown> = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(MediaCard, {
    props: { item: makeItem(), type: 'video', scale: 100, ...props },
    global: {
      plugins: [pinia, i18n],
      components: {
        'fun-card': FunCard,
        'fun-tag': FunTag,
      },
    },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

type SfcTemplateNode = {
  tag?: string
  props?: Array<{
    name?: string
    arg?: { content?: string }
    exp?: { content?: string }
  }>
  children?: SfcTemplateNode[]
  branches?: Array<{ children?: SfcTemplateNode[] }>
}

function collectMediaCardTemplateNodes(node: SfcTemplateNode): SfcTemplateNode[] {
  const matches: SfcTemplateNode[] = []
  if (node.tag === 'MediaCard') matches.push(node)

  for (const child of node.children ?? []) {
    matches.push(...collectMediaCardTemplateNodes(child))
  }
  for (const branch of node.branches ?? []) {
    for (const child of branch.children ?? []) {
      matches.push(...collectMediaCardTemplateNodes(child))
    }
  }
  return matches
}

function readsLiteralTrueBinding(node: SfcTemplateNode, propName: string): boolean {
  const binding = node.props?.find(prop => prop.name === 'bind' && prop.arg?.content === propName)
  return binding?.exp?.content === 'true'
}

function mockElectronApi() {
  return {
    getFileIcon: vi.fn().mockResolvedValue({ success: true, icon: 'data:image/png;base64,fixture' }),
    listFiles: vi.fn().mockResolvedValue({ success: true, files: [] }),
    renameFolder: vi.fn().mockResolvedValue({ success: false }),
    listImageFiles: vi.fn().mockResolvedValue({ success: true, files: [] }),
    readFileAsDataUrl: vi.fn().mockResolvedValue(null),
    getFileUrl: vi.fn().mockResolvedValue({ success: false }),
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
  setLanguage('zh-CN')
  __resetThemeAssetsForTest()
  vi.mocked(getGameScreenshotFolderPath).mockReset()
})

afterEach(() => {
  const cleanupFailures: unknown[] = []
  const cleanup = (action: () => void) => {
    try {
      action()
    } catch (error) {
      cleanupFailures.push(error)
    }
  }

  for (const wrapper of mounted.splice(0)) cleanup(() => wrapper.unmount())
  let pendingOwnedTimerCount = 0
  cleanup(() => {
    pendingOwnedTimerCount = vi.isFakeTimers() ? vi.getTimerCount() : 0
  })
  cleanup(() => vi.useRealTimers())
  cleanup(() => vi.restoreAllMocks())
  cleanup(() => vi.unstubAllGlobals())
  cleanup(() => __resetThemeAssetsForTest())
  cleanup(() => setLanguage('zh-CN'))
  cleanup(() => { document.body.innerHTML = '' })
  cleanup(() => expect(pendingOwnedTimerCount).toBe(0))

  if (cleanupFailures.length > 0) throw cleanupFailures[0]
})

describe('Electron MediaCard 聚合只读兼容', () => {
  it('不可用或失败的 EXE icon 保留普通标题回退且不写缓存', async () => {
    const electronApi = mockElectronApi()
    electronApi.getFileIcon.mockResolvedValue({ success: false, icon: '' })
    vi.stubGlobal('electronAPI', electronApi)
    const unavailablePath = 'C:/owned-fixture/Unavailable-unique.exe'
    const unavailable = mountCard({
      item: makeItem({ resourcePath: unavailablePath }),
      type: 'game',
      isElectronEnvironment: false,
    })
    const unavailableVm = unavailable.vm as any

    try {
      await unavailableVm.loadExeIcon()
      expect(electronApi.getFileIcon).not.toHaveBeenCalled()
      expect(unavailableVm.exeIconCache[unavailablePath]).toBeUndefined()
      expect(unavailable.find('.media-title').text()).toContain('Electron compatibility card')
    } finally {
      unavailable.unmount()
      const index = mounted.indexOf(unavailable)
      if (index >= 0) mounted.splice(index, 1)
    }

    const failurePath = 'C:/owned-fixture/Failure-unique.exe'
    const failure = mountCard({
      item: makeItem({ resourcePath: failurePath }),
      type: 'game',
      isElectronEnvironment: true,
    })
    const failureVm = failure.vm as any
    try {
      await failureVm.loadExeIcon()
      expect(electronApi.getFileIcon).toHaveBeenCalledWith(failurePath, 32)
      expect(failureVm.exeIconCache[failurePath]).toBeUndefined()
      expect(failureVm.exeIcon).toBeNull()
      expect(failure.find('.media-title').text()).toContain('Electron compatibility card')
      expect(failure.find('.exe-icon').exists()).toBe(false)
    } finally {
      failure.unmount()
      const index = mounted.indexOf(failure)
      if (index >= 0) mounted.splice(index, 1)
    }
  })

  it.each([30, 60, 100, 150])('摘要底栏随短标题收紧，scale=%i 保留长标题全文与现有双行规则', scale => {
    const short = mountCard({
      item: makeItem({ name: 'QA 1' }), type: 'image', scale,
      resourceLibraryPresentation: true, resourceLibrarySummaryOnly: true,
    })
    const longTitle = '用于确认标题仍然能够换行并且完整名称可以查看的很长中文资源标题'
    const long = mountCard({
      item: makeItem({ name: longTitle }), type: 'image', scale,
      resourceLibraryPresentation: true, resourceLibrarySummaryOnly: true,
    })
    expect(short.get('.media-title').text()).toBe('QA 1')
    expect(long.get('.media-title > span').text()).toBe(longTitle)
    expect(long.get('.media-title > span').attributes('title')).toBe(longTitle)
    expect(short.attributes('style')).toContain(`--card-scale: ${scale / 100}`)
    expect(short.get('.media-info').findAll(':scope > *')).toHaveLength(1)
    expect(short.get('.media-image img').attributes('src')).toBe('file:///owned-fixture-cover.png')
  })

  it.each([15, 30, 150])('完整卡 scale=%i 保留类型元数据、不可用提示与可操作按钮', scale => {
    const wrapper = mountCard({
      item: makeItem({ fileExists: false, name: '带类型信息的中文资源标题', isFavorite: true }),
      type: 'video', scale, resourceLibraryPresentation: true, resourceLibrarySummaryOnly: false,
      resourceLibraryMeta: 'MKV · 1920 × 1080',
    })
    expect(wrapper.get('.resource-library-meta-value').text()).toBe('MKV · 1920 × 1080')
    expect(wrapper.get('.resource-library-type').text()).not.toBe('')
    expect(wrapper.find('.resource-library-availability').exists()).toBe(true)
    expect(wrapper.find('.file-error-icon').exists()).toBe(true)
    expect(wrapper.find('.favorite-indicator').exists()).toBe(true)
    expect(wrapper.find('.resource-library-action').exists()).toBe(true)
    expect(wrapper.attributes('aria-label')).toBe('带类型信息的中文资源标题')
    expect(wrapper.attributes('style')).toContain(`--card-scale: ${scale / 100}`)
    expect(wrapper.find('.media-title').exists()).toBe(scale >= 30)
    expect(wrapper.find('.media-badge').exists()).toBe(scale >= 30)
  })

  it('最小15%摘要卡沿用封面优先模式，空底栏可收起但可访问名称保留', () => {
    const wrapper = mountCard({
      item: makeItem({ name: '最小缩放下仍可识别的完整标题' }), type: 'image', scale: 15,
      resourceLibraryPresentation: true, resourceLibrarySummaryOnly: true,
    })
    expect(wrapper.find('.media-title').exists()).toBe(false)
    expect(wrapper.get('.media-info').element.children).toHaveLength(0)
    expect(wrapper.attributes('aria-label')).toBe('最小缩放下仍可识别的完整标题')
    const rules = compileMediaCardRules()
    expect(declaration(findCompiledSelector(rules, '.media-card--resource-library .media-info:empty').rule, 'display').value).toBe('none')
  })

  it('真实编译 CSS 不再为空标题行预留高度，底栏使用材质无关的语义内边距', () => {
    const rules = compileMediaCardRules()
    const info = findCompiledSelector(rules, '.media-card--resource-library .media-info').rule
    expect(declaration(info, 'flex').value).toBe('0 0 auto')
    expect(declaration(info, 'min-height').value).toBe('0')
    expect(declaration(info, 'padding-block').value).toBe('var(--spacing-sm, 8px)')
    expect(declaration(info, 'padding-inline').value).toBe('var(--spacing-md, 12px)')
    expect(declaration(findCompiledSelector(rules, '.media-card--resource-library .media-info > :last-child').rule, 'margin-bottom').value).toBe('0')
    const title = findCompiledSelector(rules, '.media-card--resource-library .media-title > span').rule
    expect(title.nodes.some(node => node.type === 'decl' && ['height', 'min-height', 'max-height'].includes(node.prop))).toBe(false)
    expect(declaration(title, 'white-space').value).toBe('normal')
    expect(declaration(title, '-webkit-line-clamp').value).toBe('var(--resource-card-title-lines, 2)')
    // Covers retain their theme-driven geometry and the card never gains a clipping height.
    expect(declaration(findCompiledSelector(rules, '.media-card--resource-library .media-image').rule, 'aspect-ratio').value).toBe('var(--media-card-cover-ratio, 16/9)')
    expect(declaration(findCompiledSelector(rules, '.media-card[data-type]').rule, 'overflow').value).toBe('visible')
  })

  it('普通摘要卡隐藏动作、类型与通用细节，但保留文件错误提示', () => {
    const wrapper = mountCard({
      item: makeItem({ fileExists: false }),
      type: 'video',
      resourceLibraryPresentation: true,
      resourceLibrarySummaryOnly: true,
      resourceLibraryMeta: 'MKV',
      aggregateReadOnly: false,
    })

    expect(wrapper.props()).toHaveProperty('aggregateReadOnly', false)
    expect(wrapper.find('.resource-library-meta').exists()).toBe(true)
    expect(wrapper.find('.resource-library-availability').exists()).toBe(true)
    expect(wrapper.find('.file-error-icon').exists()).toBe(true)
    expect(wrapper.find('.resource-library-type').exists()).toBe(false)
    expect(wrapper.find('.resource-library-meta-value').exists()).toBe(false)
    expect(wrapper.find('.media-overlay').exists()).toBe(false)
    expect(wrapper.find('.media-badge').exists()).toBe(false)
    for (const selector of ['.media-subtitle', '.media-tertiary', '.media-description', '.media-tags']) {
      expect(wrapper.find(selector).exists(), selector).toBe(false)
    }
  })

  it('普通资源库卡在 summaryOnly=false 时保留元信息与非交互 Tag', () => {
    const item = makeItem({
      subtitleField: 'Ordinary subtitle',
      extraField: 'Ordinary extra',
      description: 'Ordinary description',
      tags: ['Ordinary Tag'],
    })
    const wrapper = mountCard({
      item,
      type: 'video',
      resourceLibraryPresentation: true,
      resourceLibrarySummaryOnly: false,
      resourceLibraryMeta: 'MP4',
      aggregateReadOnly: false,
      tagsClickable: false,
    })

    expect(wrapper.find('.resource-library-type').exists()).toBe(true)
    expect(wrapper.find('.resource-library-meta-value').text()).toBe('MP4')
    expect(wrapper.find('.media-subtitle').text()).toBe('Ordinary subtitle')
    expect(wrapper.find('.media-tertiary').text()).toBe('Ordinary extra')
    expect(wrapper.find('.media-description').text()).toBe('Ordinary description')
    expect(wrapper.findAll('.media-tag-clickable')).toHaveLength(0)
    expect(wrapper.findAll('.fun-tag')).toHaveLength(1)
    expect(wrapper.find('.media-overlay').exists()).toBe(true)
  })

  it('默认封面按原 coverImagePath 判断，并由真实 scoped CSS 级联保证各模式 contain', () => {
    const emptyLibraryCover = mountCard({
      item: makeItem({ coverPath: '' }),
      type: 'video',
      resourceLibraryPresentation: true,
    })
    const realLibraryCover = mountCard({
      item: makeItem({ coverPath: 'file:///owned-fixture-real-cover.png' }),
      type: 'video',
      resourceLibraryPresentation: true,
    })
    const emptyAggregateCover = mountCard({
      item: makeItem({ coverPath: '' }),
      type: 'video',
      aggregateReadOnly: true,
    })

    expect(emptyLibraryCover.find('.media-image').classes()).toContain('media-image--default-cover')
    expect(realLibraryCover.find('.media-image').classes()).not.toContain('media-image--default-cover')
    expect(emptyAggregateCover.find('.media-image').classes()).toContain('media-image--default-cover')

    const rules = compileMediaCardRules()
    const baseSelector = '.media-image img'

    for (const mode of ['resource-library', 'aggregate-readonly'] as const) {
      const coverModeSelector = modeSelector(mode)
      for (const type of ['video', 'novel'] as const) {
        const typeSelector = `.media-card[data-type=${type}] .media-image img`
        const defaultSelector = defaultCoverSelector(mode)
        const existingDefaultSelector = hasCompiledSelector(rules, defaultSelector)
          ? defaultSelector
          : '.media-image--default-cover img'
        const winner = cascadeWinner(rules, [baseSelector, typeSelector, coverModeSelector, existingDefaultSelector])
        expect(declaration(winner.rule, 'object-fit').value).toBe('contain')
        expect(stripMediaCardScopeAttribute(winner.selector)).toBe(defaultSelector)

        const compiledDefault = hasCompiledSelector(rules, defaultSelector)
          ? findCompiledSelector(rules, defaultSelector)
          : undefined
        expect(compiledDefault).toBeDefined()
        for (const competingSelector of [baseSelector, typeSelector, coverModeSelector]) {
          const competitor = findCompiledSelector(rules, competingSelector)
          expect(compareSpecificity(compiledDefault!.selector, competitor.selector)).toBeGreaterThan(0)
        }

        const realCoverWinner = cascadeWinner(rules, [baseSelector, typeSelector, coverModeSelector])
        expect(declaration(realCoverWinner.rule, 'object-fit').value).toBe('cover')
      }

      const imageSelector = imageModeSelector(mode)
      const realImageWinner = cascadeWinner(rules, [baseSelector, coverModeSelector, imageSelector])
      expect(declaration(realImageWinner.rule, 'object-fit').value).toBe('contain')

      const defaultImageSelector = defaultCoverSelector(mode)
      const defaultImageWinner = cascadeWinner(rules, [baseSelector, coverModeSelector, imageSelector, defaultImageSelector])
      expect(declaration(defaultImageWinner.rule, 'object-fit').value).toBe('contain')
      expect(stripMediaCardScopeAttribute(defaultImageWinner.selector)).toBe(defaultImageSelector)
    }
  })

  it('聚合只读优先于 summaryOnly，保留类型/Tag 且不启动旧读取和动作', async () => {
    vi.useFakeTimers()
    const electronApi = mockElectronApi()
    vi.stubGlobal('electronAPI', electronApi)
    vi.mocked(getGameScreenshotFolderPath).mockResolvedValue('C:/owned-fixture/screenshots')

    const item = makeItem({ coverPath: '', fileExists: false, resourcePath: 'C:/owned-fixture/Game.exe' })
    const wrapper = mountCard({
      item,
      type: 'game',
      isElectronEnvironment: true,
      aggregateReadOnly: true,
      aggregateTypeLabel: '游戏类型',
      resourceLibraryPresentation: true,
      resourceLibrarySummaryOnly: true,
      resourceLibraryMeta: 'legacy metadata',
      isMultiSelectMode: true,
      isSelected: true,
      groupBadge: 'owned-fixture-group',
    })
    const card = wrapper.find('.media-card')

    expect(vi.getTimerCount()).toBe(0)
    expect(wrapper.find('[data-testid="aggregate-type-label"]').text()).toBe('游戏类型')
    expect(wrapper.findAll('.media-tag-clickable')).toHaveLength(2)
    expect(wrapper.find('.resource-library-meta').exists()).toBe(false)
    expect(wrapper.find('.top-left-indicators').exists()).toBe(false)
    expect(wrapper.find('.media-overlay').exists()).toBe(false)
    expect(wrapper.find('.multi-select-checkbox').exists()).toBe(false)

    await card.trigger('click')
    await card.trigger('keydown', { key: 'Enter', code: 'Enter' })
    await wrapper.findAll('.media-tag-clickable')[0].trigger('click')
    const contextEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    card.element.dispatchEvent(contextEvent)
    expect(vi.getTimerCount()).toBe(0)

    expect(wrapper.emitted('click')).toEqual([[item], [item]])
    expect(wrapper.emitted('tag-click')).toEqual([['Original Tag']])
    expect(wrapper.emitted('toggle-select')).toBeUndefined()
    expect(wrapper.emitted('action')).toBeUndefined()
    expect(wrapper.emitted('contextmenu')).toBeUndefined()
    expect(contextEvent.defaultPrevented).toBe(true)
    expect(getGameScreenshotFolderPath).not.toHaveBeenCalled()
    expect(electronApi.getFileIcon).not.toHaveBeenCalled()
    expect(electronApi.listFiles).not.toHaveBeenCalled()
    expect(electronApi.listImageFiles).not.toHaveBeenCalled()
    expect(electronApi.readFileAsDataUrl).not.toHaveBeenCalled()
    expect(electronApi.getFileUrl).not.toHaveBeenCalled()
  })

  it('GRV两个真实MediaCard摘要入口通过真实消费者保留名称、封面、不可用、选择与点击', async () => {
    const genericResourceViewPath = resolve(process.cwd(), 'src/components/GenericResourceView.vue')
    const parsed = parse(readFileSync(genericResourceViewPath, 'utf8'), { filename: genericResourceViewPath })
    expect(parsed.errors).toEqual([])

    const templateAst = parsed.descriptor.template?.ast as unknown as SfcTemplateNode | undefined
    if (!templateAst) throw new Error('GenericResourceView must retain its parsed Vue template AST')
    const mediaCardNodes = collectMediaCardTemplateNodes(templateAst)
    expect(mediaCardNodes).toHaveLength(2)

    for (const [index, templateNode] of mediaCardNodes.entries()) {
      const itemName = `GRV summary fixture ${index + 1}`
      const coverPath = 'file:///owned-fixture-summary-cover.png'
      const item = makeItem({ name: itemName, coverPath, fileExists: false })
      const wrapper = mountCard({
        item,
        type: 'video',
        fileExists: false,
        isElectronEnvironment: false,
        isDetailSelected: true,
        resourceLibraryMeta: 'synthetic fixture metadata',
        resourceLibraryPresentation: readsLiteralTrueBinding(templateNode, 'resource-library-presentation'),
        resourceLibrarySummaryOnly: readsLiteralTrueBinding(templateNode, 'resource-library-summary-only'),
      })
      const card = wrapper.find('.media-card')

      expect(card.classes()).toContain('media-card--resource-library')
      expect(card.classes()).toContain('media-card--resource-library-detail-selected')
      expect(card.find('.media-title').text()).toContain(itemName)
      expect(card.find('.media-image img').attributes('src')).toBe(coverPath)
      expect(card.find('.file-error-icon').exists()).toBe(true)
      expect(card.find('.resource-library-meta').exists()).toBe(true)
      expect(card.find('.resource-library-availability').exists()).toBe(true)
      expect(card.find('.resource-library-type').exists(), 'the real GRV summary binding must hide the type').toBe(false)
      expect(card.find('.resource-library-meta-value').exists()).toBe(false)

      for (const selector of ['.media-subtitle', '.media-tertiary', '.media-description', '.media-tags', '.media-badge', '.media-overlay']) {
        expect(card.find(selector).exists(), selector).toBe(false)
      }

      await card.trigger('click')
      expect(wrapper.emitted('click')).toEqual([[item]])
    }
  })
})
