/**
 * Round 23D 阶段四内部步骤②：资源库主集合 MediaCard 的 D 主题表现与动作边界。
 *
 * 本测试只覆盖 MediaCard 的可选表现开关，以及 GRV 主集合的真实 props/events 接线；
 * 不创建第二套资源状态，不调用 Electron API，不访问 SaveData。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { h, nextTick, reactive } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from '@vue/compiler-sfc'
import postcss, { type Rule } from 'postcss'
import { compileString } from 'sass'
import i18n, { setLanguage } from '../locales'
import MediaCard from '../components/MediaCard.vue'
import { __resetThemeAssetsForTest } from '../composables/themeAssets/useThemeAssets'
import { resourceLibraryCollectionFor } from './helpers/typed-resource-collection-components'
import { ResourceField } from '@resources/base/ResourceField.ts'

const mediaCardPath = resolve(process.cwd(), 'src/components/MediaCard.vue')
const mediaCardStylesPath = resolve(process.cwd(), 'src/styles/components/media-card.scss')
const mediaCardScopeAttribute = '[data-myhub-media-card]'

function compileMediaCardRules(): Rule[] {
  const source = readFileSync(mediaCardPath, 'utf8')
  const parsed = parse(source, { filename: mediaCardPath })
  expect(parsed.errors).toEqual([])
  expect(source).toContain("import '../styles/components/media-card.scss'")
  const styleSource = readFileSync(mediaCardStylesPath, 'utf8')
  expect(styleSource).toContain(mediaCardScopeAttribute)
  const compiled = compileString(styleSource, {
    url: new URL('file:///' + mediaCardStylesPath.replace(/\\/g, '/')),
  })
  const rules: Rule[] = []
  postcss.parse(compiled.css).walkRules(rule => {
    rules.push(rule)
  })
  return rules
}

function findCompiledSelector(rules: Rule[], selector: string): { rule: Rule; selector: string } {
  const matches = rules.flatMap(rule => rule.selector.split(',')
    .map(item => item.trim())
    .filter(item => stripMediaCardScopeAttribute(item) === selector)
    .map(item => ({ rule, selector: item })))
  expect(matches, 'compiled MediaCard stylesheet selector: ' + selector).toHaveLength(1)
  return matches[0]!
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
  return selector.split(mediaCardScopeAttribute).join('').replace(/\s+/g, ' ').trim()
}

const FUN_CARD_STUB = {
  name: 'FunCardStub',
  template: '<div class="fun-card" @click="$emit(\'click\', $event)"><slot /></div>',
  props: ['bordered', 'shadow', 'clickable'],
  emits: ['click'],
}

const FUN_TAG_STUB = {
  name: 'FunTagStub',
  template: '<span class="fun-tag-stub">{{ text }}</span>',
  props: ['text'],
}

const APP_ICON_STUB = {
  name: 'AppIconStub',
  template: '<span class="app-icon-stub" :data-icon="name" :aria-hidden="decorative ? \'true\' : undefined" />',
  props: ['name', 'decorative', 'size'],
}

const MEDIA_CARD_GLOBALS = {
  plugins: [i18n],
  stubs: {
    'fun-card': FUN_CARD_STUB,
    'fun-tag': FUN_TAG_STUB,
    'fun-progress': true,
    'fun-rating': true,
    AppIcon: APP_ICON_STUB,
  },
}

const mounted: VueWrapper[] = []
const ResourceLibraryCollection = resourceLibraryCollectionFor<Record<string, unknown>>()

function makeItem(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'resource-1',
    name: '一段足够长的资源标题，用于验证卡片不会被内容撑宽',
    resourceType: 'game',
    coverPath: 'file:///missing-cover.png',
    format: 'EXE',
    tags: ['收藏', '长标签测试'],
    addedDate: '2026-01-01T00:00:00.000Z',
    ...extra,
  }
}

function makeActionItem(actionKey: string): Record<string, unknown> {
  function ResourceRecord() {}
  Object.defineProperty(ResourceRecord, 'actionConfig', {
    value: { key: actionKey, icon: 'icon:play' },
  })
  const item = makeItem()
  Object.setPrototypeOf(item, ResourceRecord.prototype)
  return item
}

function mountCard(props: Record<string, unknown> = {}) {
  setActivePinia(createPinia())
  const wrapper = mount(MediaCard, {
    props: { item: makeItem(), type: 'game', scale: 100, ...props },
    global: MEDIA_CARD_GLOBALS,
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

function expectCoverNotBlank(wrapper: VueWrapper): void {
  const image = wrapper.find('img')
  const hasVisibleImage = Boolean(image.element.getAttribute('src')) && image.element.style.display !== 'none'
  const hasStablePlaceholder = wrapper.find('.resource-library-cover-fallback').exists()
  expect(hasVisibleImage || hasStablePlaceholder).toBe(true)
}

function mountCollection(viewMode: 'grid' | 'list', scale: number) {
  setActivePinia(createPinia())
  const wrapper = mount(ResourceLibraryCollection, {
    props: {
      items: [makeItem()],
      itemKey: 'id',
      viewMode,
      scale,
      baseWidth: 240,
      minScaledWidth: 160,
      hasVisibleFolders: false,
    },
    slots: {
      item: ({ item }: { item: Record<string, unknown> }) => h(MediaCard, {
        item,
        type: 'game',
        scale,
        resourceLibraryPresentation: true,
        resourceLibraryMeta: 'EXE',
      }),
    },
    global: MEDIA_CARD_GLOBALS,
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

beforeEach(() => {
  document.body.innerHTML = ''
  setLanguage('zh-CN')
})

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  __resetThemeAssetsForTest()
  document.body.innerHTML = ''
})

describe('MediaCard D 主题资源库表现', () => {
  it('默认关闭表现开关，旧消费方仍使用原卡片与非原生动作容器', async () => {
    const wrapper = mountCard()
    expect(wrapper.find('.media-card').classes()).not.toContain('media-card--resource-library')
    expect(wrapper.findAll('button')).toHaveLength(0)
    expect(wrapper.find('.action-button').element.tagName).toBe('DIV')

    await wrapper.find('.media-card').trigger('click')
    expect(wrapper.emitted('click')).toHaveLength(1)
    await wrapper.find('.action-button').trigger('click')
    expect(wrapper.emitted('action')).toHaveLength(1)
    expect(wrapper.emitted('click')).toHaveLength(1)
  })

  it('默认关闭时同封面 key 仅刷新标题不重建旧图片或其 FSM 状态', async () => {
    const wrapper = mountCard()
    const oldImage = wrapper.find('img')
    await oldImage.trigger('error')
    const oldStep = oldImage.attributes('data-cover-fallback-step')
    const oldSrc = oldImage.element.getAttribute('src')

    await wrapper.setProps({ item: makeItem({ name: '刷新后的标题' }) })
    const currentImage = wrapper.find('img')
    expect(currentImage.element).toBe(oldImage.element)
    expect(currentImage.attributes('alt')).toBe('刷新后的标题')
    expect(currentImage.attributes('data-cover-fallback-step')).toBe(oldStep)
    expect(currentImage.element.getAttribute('src')).toBe(oldSrc)
  })

  it('启用后只渲染一个原生主动作按钮，并将类型、真实元信息和不可用状态分层显示', async () => {
    const wrapper = mountCard({
      item: makeActionItem('launch'),
      resourceLibraryPresentation: true,
      resourceLibraryMeta: 'EXE',
      fileExists: false,
    })
    expect(wrapper.find('.media-card').classes()).toContain('media-card--resource-library')
    expect(wrapper.find('[data-testid="resource-library-meta"]').text()).toContain('游戏')
    expect(wrapper.find('[data-testid="resource-library-meta"]').text()).toContain('EXE')
    expect(wrapper.find('.resource-library-availability').text()).toBe('资源不可用')
    expect(wrapper.findAll('button')).toHaveLength(1)

    const action = wrapper.find('button.resource-library-action')
    expect(action.attributes('aria-label')).toBe('启动资源')
    await action.trigger('click')
    await action.trigger('keydown.enter')
    await action.trigger('keydown.space')
    expect(wrapper.emitted('action')).toHaveLength(3)
    expect(wrapper.emitted('click')).toBeUndefined()
  })

  it('保留单击选详情、标签交互和多选动作的边界，详情选中与多选高亮分开', async () => {
    const wrapper = mountCard({ resourceLibraryPresentation: true, tagsClickable: true })
    const tag = wrapper.find('.media-tag-clickable')
    await tag.trigger('click')
    await tag.trigger('keydown.enter')
    await tag.trigger('keydown.space')
    expect(wrapper.emitted('tag-click')).toHaveLength(3)
    expect(wrapper.emitted('click')).toBeUndefined()

    await wrapper.setProps({ isMultiSelectMode: true, isSelected: true })
    expect(wrapper.find('.media-card').classes()).toContain('media-card--resource-library-multi-selected')
    expect(wrapper.find('.media-card').classes()).not.toContain('media-card--resource-library-detail-selected')
    await wrapper.find('.media-card').trigger('click')
    expect(wrapper.emitted('toggle-select')).toHaveLength(1)
    expect(wrapper.findAll('button')).toHaveLength(0)

    await wrapper.setProps({ isMultiSelectMode: false, isSelected: false, isDetailSelected: true })
    expect(wrapper.find('.media-card').classes()).toContain('media-card--resource-library-detail-selected')
    expect(wrapper.find('.media-card').classes()).not.toContain('media-card--resource-library-multi-selected')
    await wrapper.find('.media-card').trigger('click')
    expect(wrapper.emitted('click')).toHaveLength(1)
  })

  it('封面终态显示稳定占位，资源身份和主题变化会解除旧终态', async () => {
    const wrapper = mountCard({ resourceLibraryPresentation: true })
    const firstImage = wrapper.find('img')
    await firstImage.trigger('error')
    await firstImage.trigger('error')
    await firstImage.trigger('error')

    expect(firstImage.element.getAttribute('data-cover-fallback-step')).toBe('end')
    expect(firstImage.element.getAttribute('src')).toBeNull()
    expect(wrapper.find('.resource-library-cover-fallback').exists()).toBe(true)
    expect(wrapper.find('.resource-library-cover-fallback').text()).toBe('封面不可用，已显示类型占位')

    window.dispatchEvent(new CustomEvent('appearance-changed', { detail: { themeId: 'd' } }))
    await nextTick()
    expect(wrapper.find('.resource-library-cover-fallback').exists()).toBe(false)
    expect(wrapper.find('img').element.getAttribute('data-cover-fallback-step')).toBeNull()

    await wrapper.setProps({ item: makeItem({ id: 'resource-2', coverPath: 'file:///next-cover.png' }) })
    await nextTick()
    expect(wrapper.find('.resource-library-cover-fallback').exists()).toBe(false)
    expect(wrapper.find('img').element.getAttribute('src')).toContain('next-cover.png')
  })

  it('同一资源的封面来源变化和 ResourceField.value 变化均隔离旧图片终态及晚到 error', async () => {
    const validCover = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs='
    const item = reactive(makeItem())
    const wrapper = mountCard({ item, resourceLibraryPresentation: true })
    const oldImage = wrapper.find('img')

    await oldImage.trigger('error')
    await oldImage.trigger('error')
    await oldImage.trigger('error')
    expect(wrapper.find('.resource-library-cover-fallback').exists()).toBe(true)

    item.coverPath = validCover
    await nextTick()
    const currentImage = wrapper.find('img')
    expect(currentImage.element).not.toBe(oldImage.element)
    expect(currentImage.element.getAttribute('src')).toBe(validCover)
    expect(wrapper.find('.resource-library-cover-fallback').exists()).toBe(false)

    await oldImage.trigger('error')
    expect(wrapper.find('.resource-library-cover-fallback').exists()).toBe(false)

    const coverField = new ResourceField<string>({ defaultValue: 'file:///field-cover.png', saveable: true })
    const fieldItem = reactive(makeItem({ id: 'resource-field', coverPath: coverField }))
    const fieldWrapper = mountCard({ item: fieldItem, resourceLibraryPresentation: true })
    const fieldImage = fieldWrapper.find('img')
    await fieldImage.trigger('error')
    await fieldImage.trigger('error')
    await fieldImage.trigger('error')
    expect(fieldWrapper.find('.resource-library-cover-fallback').exists()).toBe(true)

    const reactiveCoverField = fieldItem.coverPath
    if (!(reactiveCoverField instanceof ResourceField)) throw new Error('测试夹具未保留 ResourceField')
    reactiveCoverField.value = validCover
    await nextTick()
    expect(fieldWrapper.find('img').element.getAttribute('src')).toBe(validCover)
    expect(fieldWrapper.find('.resource-library-cover-fallback').exists()).toBe(false)
  })

  it('终态后直接开关往返仍保留当前封面，重复旧 error 不会重开占位', async () => {
    const wrapper = mountCard({ resourceLibraryPresentation: true })
    const image = wrapper.find('img')
    await image.trigger('error')
    await image.trigger('error')
    await image.trigger('error')
    expect(wrapper.find('.resource-library-cover-fallback').exists()).toBe(true)

    await image.trigger('error')
    expect(wrapper.find('.resource-library-cover-fallback').exists()).toBe(true)
    await wrapper.setProps({ resourceLibraryPresentation: false })
    await wrapper.setProps({ resourceLibraryPresentation: true })
    expectCoverNotBlank(wrapper)
    expect(wrapper.find('img').element.style.display).not.toBe('none')
    expect(wrapper.find('img').element.getAttribute('src')).toBeTruthy()

    await wrapper.find('img').trigger('error')
    await wrapper.find('img').trigger('error')
    await wrapper.find('img').trigger('error')
    expect(wrapper.find('img').element.getAttribute('data-cover-fallback-step')).toBe('end')
    await wrapper.setProps({ type: 'image' })
    expectCoverNotBlank(wrapper)
    expect(wrapper.find('img').element.style.display).not.toBe('none')
    expect(wrapper.find('img').element.getAttribute('src')).toBeTruthy()
  })

  it('终态后替换同 id/type/source/theme 的新 item 也会重建当前封面，不留下空白', async () => {
    const wrapper = mountCard({ resourceLibraryPresentation: true })
    const oldImage = wrapper.find('img')
    await oldImage.trigger('error')
    await oldImage.trigger('error')
    await oldImage.trigger('error')
    expect(oldImage.element.getAttribute('data-cover-fallback-step')).toBe('end')
    expect(oldImage.element.getAttribute('src')).toBeNull()

    await wrapper.setProps({ item: makeItem() })
    const currentImage = wrapper.find('img')
    expect(currentImage.element).not.toBe(oldImage.element)
    expect(currentImage.element.getAttribute('src')).toBeTruthy()
    expect(currentImage.element.style.display).not.toBe('none')
    expect(wrapper.find('.resource-library-cover-fallback').exists()).toBe(false)
    expectCoverNotBlank(wrapper)
  })

  it('小缩放仍保持可读层级，网格与列表复用同一个开启后的 MediaCard', async () => {
    const grid = mountCollection('grid', 30)
    expect(grid.find('.resource-library-collection').exists()).toBe(true)
    expect(grid.find('.resource-collection__items').attributes('data-view-mode')).toBe('grid')
    expect(grid.find('.resource-collection__items').attributes('style'))
      .toContain('minmax(min(100%, 160px, max(180px, calc((100% - var(--resource-library-grid-gap, 20px)) / 2))), 1fr)')
    expect(grid.find('.media-card--resource-library').exists()).toBe(true)
    expect(grid.find('[data-testid="resource-library-meta"]').text()).toContain('EXE')

    const list = mountCollection('list', 30)
    expect(list.find('.resource-collection__items').attributes('data-view-mode')).toBe('list')
    expect(list.find('.media-card--resource-library').exists()).toBe(true)
    expect(list.find('.resource-collection__item').attributes('role')).toBe('listitem')
  })

  it('四语言均提供非空本地化动作与封面占位辅助名称', async () => {
    for (const language of ['zh-CN', 'zh-TW', 'en', 'ja']) {
      setLanguage(language)
      const wrapper = mountCard({ resourceLibraryPresentation: true })
      const action = wrapper.find('button.resource-library-action')
      expect(action.attributes('aria-label')).toBeTruthy()
      await wrapper.find('img').trigger('error')
      await wrapper.find('img').trigger('error')
      await wrapper.find('img').trigger('error')
      expect(wrapper.find('.resource-library-cover-fallback').attributes('aria-label')).toBeTruthy()
      wrapper.unmount()
      mounted.splice(mounted.indexOf(wrapper), 1)
    }
  })
})

describe('GRV 主集合 MediaCard 真实接线', () => {
  it('主集合与类型化文件夹行保留 D 表现、详情及统一安全动作回调', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/components/MyhubResourceView.vue'), 'utf8')
    const itemSlotStart = source.indexOf('<template #item="{ item, viewMode: itemViewMode }">')
    const supplementalStart = source.indexOf('<template #supplemental>', itemSlotStart)
    expect(itemSlotStart).toBeGreaterThanOrEqual(0)
    expect(supplementalStart).toBeGreaterThan(itemSlotStart)
    const mainItemSlot = source.slice(itemSlotStart, supplementalStart)
    const mediaCardStart = mainItemSlot.indexOf('<MediaCard')
    const mediaCardEnd = mainItemSlot.indexOf('/>', mediaCardStart)
    expect(mediaCardStart).toBeGreaterThanOrEqual(0)
    expect(mediaCardEnd).toBeGreaterThan(mediaCardStart)
    const mainMediaCard = mainItemSlot.slice(mediaCardStart, mediaCardEnd + 2)

    expect(mainMediaCard).toContain(':resource-library-presentation="true"')
    expect(mainMediaCard).toContain(':is-detail-selected="showDetailDialog && selectedItem === item"')
    expect(mainMediaCard).toContain(':resource-library-meta="getResourceLibraryCardMeta(item)"')
    expect(mainMediaCard).toContain('@click="handleQuickLookRootClick($event, item)"')
    expect(mainMediaCard).toContain('@action="resourceLibraryActions.onResourceAction"')
    expect(mainMediaCard).not.toContain(':resource-library-presentation="!!folder"')

    const supplemental = source.slice(supplementalStart)
    const folderCardStart = supplemental.indexOf('<ExpandableResourceFolderCard')
    const folderCardEnd = supplemental.indexOf('/>', folderCardStart)
    expect(folderCardStart).toBeGreaterThanOrEqual(0)
    expect(folderCardEnd).toBeGreaterThan(folderCardStart)
    expect(supplemental.slice(folderCardStart, folderCardEnd + 2)).toContain(':resource-library-presentation="true"')

    const folderRowSlot = supplemental.indexOf('<template #resource-card="{ resource }">')
    expect(folderRowSlot).toBeGreaterThan(folderCardEnd)
    const nestedMediaCardStart = supplemental.indexOf('<MediaCard', folderRowSlot)
    const nestedMediaCardEnd = supplemental.indexOf('/>', nestedMediaCardStart)
    expect(nestedMediaCardStart).toBeGreaterThanOrEqual(0)
    expect(nestedMediaCardEnd).toBeGreaterThan(nestedMediaCardStart)
    const nestedMediaCard = supplemental.slice(nestedMediaCardStart, nestedMediaCardEnd + 2)
    const cardResource = 'getFolderTreeResourceInstance(resource) || resource'
    expect(nestedMediaCard).toContain(':item="' + cardResource + '"')
    expect(nestedMediaCard).toContain(':type="getFolderTreeMediaCardType(resource)"')
    expect(nestedMediaCard).toContain(':file-exists="getFileExists(' + cardResource + ')"')
    expect(nestedMediaCard).toContain(':is-running="isResourceRunning(' + cardResource + ')"')
    expect(nestedMediaCard).toContain(':is-selected="isItemSelected(' + cardResource + ')"')
    expect(nestedMediaCard).toContain(':is-detail-selected="showDetailDialog && selectedItem === (' + cardResource + ')"')
    expect(nestedMediaCard).toContain(':resource-library-presentation="true"')
    expect(nestedMediaCard).toContain(':resource-library-meta="getFolderTreeResourceMeta(resource)"')
    expect(nestedMediaCard).toContain('@click="handleFolderTreeResourceClick(resource, $event)"')
    expect(nestedMediaCard).toContain('@contextmenu="handleFolderTreeResourceContextMenu($event, resource)"')
    expect(nestedMediaCard).toContain('@toggle-select="toggleFolderTreeResourceSelection(resource)"')
    expect(nestedMediaCard).toContain(':tags-clickable="true"')
    expect(nestedMediaCard).toContain('@action="resourceLibraryActions.onResourceAction"')
    expect(nestedMediaCard).toContain('@tag-click="handleTagClick"')
  })

  it('D 卡片真实 scoped CSS 保留主题、焦点和不超过 2px 的指针 hover', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/components/MediaCard.vue'), 'utf8')
    const rules = compileMediaCardRules()
    const { rule: title, selector: titleSelector } = findCompiledSelector(rules, '.media-title > .media-title-text')
    expect(titleSelector).toBe('[data-myhub-media-card] .media-title > .media-title-text')
    expect(declaration(title, 'display').value).toBe('-webkit-box')
    expect(declaration(title, '-webkit-box-orient').value).toBe('vertical')
    expect(declaration(title, '-webkit-line-clamp').value).toBe('var(--resource-card-title-lines, 2)')
    expect(declaration(title, 'min-width').value).toBe('0')
    expect(declaration(title, 'white-space').value).toBe('normal')
    expect(declaration(title, 'overflow').value).toBe('hidden')
    expect(declaration(title, 'overflow-wrap').value).toBe('anywhere')

    const hoverRules = rules.filter(rule => rule.selector.split(',')
      .some(selector => stripMediaCardScopeAttribute(selector.trim()) === '.media-card[data-type].media-card--resource-library:hover'))
    expect(hoverRules).toHaveLength(2)
    const baseHover = hoverRules.find(rule => rule.parent.type !== 'atrule')
    const motionHover = hoverRules.find(rule => rule.parent.type === 'atrule'
      && rule.parent.params === '(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)')
    expect(baseHover).toBeDefined()
    expect(motionHover).toBeDefined()
    expect(declaration(baseHover!, 'transform').value).toBe('none')
    const transform = declaration(motionHover!, 'transform').value
    const translateY = transform.match(/translateY\(\s*(-?\d+(?:\.\d+)?)px\s*\)/)
    expect(translateY).not.toBeNull()
    expect(Math.abs(Number(translateY?.[1]))).toBeLessThanOrEqual(2)

    for (const theme of ['a', 'b', 'd']) {
      expect(findCompiledSelector(rules, `[data-theme=${theme}] .media-card[data-type].media-card--resource-library`).rule)
        .toBeDefined()
    }
    const cardFocus = rules.find(rule => rule.parent.type !== 'atrule'
      && rule.selector.split(',').some(selector => stripMediaCardScopeAttribute(selector.trim())
        === '.media-card[data-type].media-card--resource-library:focus-visible'))
    expect(cardFocus).toBeDefined()
    expect(declaration(cardFocus!, 'outline').value).toBe('3px solid var(--media-card-accent)')
    expect(declaration(cardFocus!, 'outline-offset').value).toBe('3px')

    const actionFocus = findCompiledSelector(rules, '.action-button:focus-visible').rule
    expect(declaration(actionFocus, 'outline').value).toMatch(/^2px solid /)
    expect(source).not.toContain('grid-template-columns: repeat(5')
  })
})
