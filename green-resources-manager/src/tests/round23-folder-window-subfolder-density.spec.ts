import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createI18n } from 'vue-i18n'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as postcss from 'postcss'
import zhCN from '../locales/zh-CN/common.json'

vi.mock('../configs/pages/PageConfigLoader', () => ({
  pageConfigLoader: {
    ready: vi.fn().mockResolvedValue(undefined),
    getAllPageConfigs: vi.fn().mockReturnValue([]),
    getInstance: vi.fn(),
  },
}))

vi.mock('../utils/PageConfigManager', () => ({
  default: {
    init: vi.fn().mockResolvedValue(undefined),
    getPage: vi.fn().mockResolvedValue({ id: 'games', resourceTypes: ['Game'] }),
  },
}))

vi.mock('../components/GenericResourceView.vue', () => ({
  default: {
    name: 'GenericResourceView',
    props: ['pageConfig', 'folderWindowScope', 'workspaceTabState'],
    template: '<main class="generic-resource-view"></main>',
  },
}))

vi.mock('../components/FolderBreadcrumb.vue', () => ({
  default: {
    name: 'FolderBreadcrumb',
    props: ['ancestors', 'currentName', 'pageLabel', 'loading'],
    template: '<header class="folder-breadcrumb">{{ currentName }}</header>',
  },
}))

vi.mock('../components/common/AppIcon.vue', () => ({
  default: { name: 'AppIcon', template: '<span aria-hidden="true"></span>' },
}))

import FolderWindowPage from '../pages/FolderWindowPage.vue'

const pageFile = resolve(process.cwd(), 'src', 'pages', 'FolderWindowPage.vue')
const pageSource = readFileSync(pageFile, 'utf8')
const parsedPage = parse(pageSource, { filename: pageFile })
if (parsedPage.errors.length > 0) throw new Error(parsedPage.errors.map(String).join('\n'))
const pageStyle = parsedPage.descriptor.styles.find((style) => style.scoped)
if (!pageStyle) throw new Error('FolderWindowPage.vue has no scoped style block')
const pageScopeId = Reflect.get(FolderWindowPage as unknown as object, '__scopeId')
if (typeof pageScopeId !== 'string') throw new Error('FolderWindowPage.vue has no Vue scope id')
const compiledPageStyle = compileStyle({
  filename: pageFile,
  id: pageScopeId,
  source: pageStyle.content,
  scoped: pageStyle.scoped,
})
if (compiledPageStyle.errors.length > 0) throw new Error(compiledPageStyle.errors.map(String).join('\n'))
// happy-dom cannot compute flex geometry and drops this min()-based flex shorthand from CSSOM.
// Inspect the compiled production CSS with PostCSS while matching its selectors to mounted nodes.
const compiledCss = postcss.parse(compiledPageStyle.code)

type FolderFixture = { id: string; name: string; defaultOpenMode?: 'inline' | 'window' }
type TestApi = {
  folderGet: ReturnType<typeof vi.fn>
  folderTreeChildren: ReturnType<typeof vi.fn>
  folderAncestors: ReturnType<typeof vi.fn>
}

const wrappers: VueWrapper[] = []
let electronApiDescriptor: PropertyDescriptor | undefined

function styleRulesFor(element: Element, nodes: postcss.ChildNode[] = compiledCss.nodes): postcss.Rule[] {
  return nodes.filter((node): node is postcss.Rule => {
    if (node.type !== 'rule') return false
    return node.selector.split(',').some((selector) => {
      try {
        return element.matches(selector.trim())
      } catch {
        return false
      }
    })
  })
}

function declarationFor(element: Element, property: string, nodes?: postcss.ChildNode[]): string | undefined {
  for (const rule of styleRulesFor(element, nodes)) {
    const declaration = rule.nodes?.find((node) => node.type === 'decl' && node.prop === property)
    if (declaration?.type === 'decl') return declaration.value.trim()
  }
  return undefined
}

function mediaNodesFor(maxWidth: string): postcss.ChildNode[] | undefined {
  const query = `(max-width:${maxWidth.replace(/\s/g, '')})`
  const mediaRule = compiledCss.nodes.find((node) => {
    return node.type === 'atrule'
      && node.name === 'media'
      && node.params.replace(/\s/g, '') === query
  })
  return mediaRule?.type === 'atrule' ? mediaRule.nodes ?? [] : undefined
}

function fixtureFolders(count: number): FolderFixture[] {
  return Array.from({ length: count }, (_, index) => ({ id: `child-${index + 1}`, name: `子文件夹 ${index + 1}` }))
}

async function mountFolderPage(children: FolderFixture[]): Promise<{ wrapper: VueWrapper; api: TestApi }> {
  const api: TestApi = {
    folderGet: vi.fn(async ({ folderId }: { folderId: string }) => ({
      ok: true,
      data: { id: folderId, pageId: 'games', name: 'Round23 根文件夹' },
    })),
    folderTreeChildren: vi.fn().mockResolvedValue({ ok: true, data: children }),
    folderAncestors: vi.fn().mockResolvedValue({ ok: true, data: [] }),
  }
  Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/folder/:folderId', name: 'folder-window', component: { template: '<div />' } }],
  })
  await router.push({ name: 'folder-window', params: { folderId: 'root' }, query: { pageId: 'games' } })
  await router.isReady()

  const i18n = createI18n({ legacy: false, locale: 'zh-CN', messages: { 'zh-CN': { common: zhCN } } })
  const wrapper = mount(FolderWindowPage, { global: { plugins: [router, i18n] } })
  wrappers.push(wrapper)
  await flushPromises()
  await vi.dynamicImportSettled()
  await flushPromises()
  await wrapper.vm.$nextTick()
  return { wrapper, api }
}

beforeEach(() => {
  electronApiDescriptor = Object.getOwnPropertyDescriptor(window, 'electronAPI')
  delete (window as Window & { electronAPI?: unknown }).electronAPI
})

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  if (electronApiDescriptor) Object.defineProperty(window, 'electronAPI', electronApiDescriptor)
  else delete (window as Window & { electronAPI?: unknown }).electronAPI
  electronApiDescriptor = undefined
})

describe('Round 23 FolderWindowPage subfolder density', () => {
  it('lets one rendered child determine the section size instead of reserving a viewport fraction', async () => {
    const { wrapper } = await mountFolderPage(fixtureFolders(1))
    const section = wrapper.find('.grm-desktop-folder-window-page__subfolders')

    expect(section.exists(), wrapper.html()).toBe(true)
    expect(section.findAll('.grm-desktop-folder-window-page__subfolder')).toHaveLength(1)
    expect(declarationFor(section.element, 'flex')).toBe('0 1 auto')
    expect(declarationFor(section.element, 'max-height')).toBe('min(32%, 16rem)')
  })

  it('keeps a many-child section capped and independently scrollable', async () => {
    const { wrapper } = await mountFolderPage(fixtureFolders(24))
    const section = wrapper.find('.grm-desktop-folder-window-page__subfolders')

    expect(section.exists(), wrapper.html()).toBe(true)
    expect(section.findAll('.grm-desktop-folder-window-page__subfolder')).toHaveLength(24)
    expect(declarationFor(section.element, 'max-height')).toBe('min(32%, 16rem)')
    expect(declarationFor(section.element, 'overflow-y')).toBe('auto')
    expect(declarationFor(section.element, 'align-content')).toBe('start')
    expect(declarationFor(section.element, 'grid-template-columns')).toContain('auto-fill')
  })

  it('preserves the flexible resource region and the established narrow breakpoint', async () => {
    const { wrapper } = await mountFolderPage(fixtureFolders(1))
    const section = wrapper.find('.grm-desktop-folder-window-page__subfolders')
    const resourceView = wrapper.find('.generic-resource-view')
    expect(section.exists(), wrapper.html()).toBe(true)
    const narrowMediaNodes = mediaNodesFor('50rem')
    const narrowCard = wrapper.find('.grm-desktop-folder-window-page__subfolder')

    expect(resourceView.exists()).toBe(true)
    expect(declarationFor(resourceView.element, 'flex')).toBe('1 1 auto')
    expect(declarationFor(resourceView.element, 'min-height')).toBe('0')
    expect(declarationFor(section.element, 'padding')).toBe('var(--spacing-sm) var(--spacing-md)')
    expect(narrowMediaNodes).toBeDefined()
    expect(declarationFor(section.element, 'padding-inline', narrowMediaNodes)).toBe('var(--spacing-sm)')
    expect(declarationFor(narrowCard.element, 'min-height', narrowMediaNodes)).toBe('2.75rem')
  })
})


describe('Folder window scoped material', () => {
  it.each(['ordinary', 'frosted'])('keeps %s paint scoped to its existing owners', async (material) => {
    const previous = document.documentElement.getAttribute('data-surface-material')
    document.documentElement.setAttribute('data-surface-material', material)
    let root: Element | undefined
    try {
      const { wrapper } = await mountFolderPage(fixtureFolders(1))
      root = wrapper.element
      document.body.appendChild(root)
      const backgroundFor = (selector: string) => declarationFor(wrapper.get(selector).element, 'background', [...compiledCss.nodes].reverse())
      const frosted = material === 'frosted'
      expect(backgroundFor('.grm-desktop-folder-window-page')).toBe(frosted ? 'transparent' : 'var(--bg-page)')
      expect(backgroundFor('.grm-desktop-folder-window-page__subfolders')).toBe(frosted ? 'transparent' : 'color-mix(in srgb, var(--bg-card) 78%, transparent)')
      expect(backgroundFor('.grm-desktop-folder-window-page__root-nav')).toBe(frosted ? 'transparent' : 'var(--bg-card)')
      expect(backgroundFor('.grm-desktop-folder-window-page__subfolder')).toBe(frosted ? 'var(--surface-reading-background, var(--bg-card))' : 'var(--bg-card)')
      const card = wrapper.get('.grm-desktop-folder-window-page__subfolder').element
      expect(declarationFor(card, 'backdrop-filter', [...compiledCss.nodes].reverse())).toBe(frosted ? 'var(--surface-reading-filter, none)' : undefined)
      if (frosted) {
        const materialRules = styleRulesFor(card).filter(rule => rule.selector.includes('data-surface-material'))
        expect(materialRules.length).toBeGreaterThan(0)
        for (const rule of materialRules) expect(rule.selector).toContain(`[${pageScopeId}]`)
      }
    } finally {
      root?.remove()
      if (previous === null) document.documentElement.removeAttribute('data-surface-material')
      else document.documentElement.setAttribute('data-surface-material', previous)
    }
  })
})
