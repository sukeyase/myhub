import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, shallowMount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { compileStyle, parse as parseSfc } from '@vue/compiler-sfc'
import { parse as parseCss, type Declaration, type Rule } from 'postcss'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import AppPageHeader from '../../components/common/AppPageHeader.vue'
import RecentView from '../../pages/RecentView.vue'
import i18n from '../../locales'

const appPageHeaderPath = resolve(process.cwd(), 'src/components/common/AppPageHeader.vue')
const appPageHeaderSource = readFileSync(appPageHeaderPath, 'utf8')
const parsedAppPageHeader = parseSfc(appPageHeaderSource, { filename: appPageHeaderPath })
if (parsedAppPageHeader.errors.length > 0) {
  throw new Error('AppPageHeader SFC parse failed: ' + String(parsedAppPageHeader.errors[0]))
}

const scopedHeaderStyle = parsedAppPageHeader.descriptor.styles.find(style => style.scoped)
if (!scopedHeaderStyle) throw new Error('AppPageHeader scoped style is missing')

const compiledHeaderStyle = compileStyle({
  filename: appPageHeaderPath,
  id: 'data-v-recent-header-readable-paint',
  source: scopedHeaderStyle.content,
  scoped: true,
})
if (compiledHeaderStyle.errors.length > 0) {
  throw new Error('AppPageHeader scoped style compile failed: ' + String(compiledHeaderStyle.errors[0]))
}

const compiledHeaderCss = parseCss(compiledHeaderStyle.code, { from: appPageHeaderPath })
const sceneReadablePaintRules: Rule[] = []
compiledHeaderCss.walkRules(rule => {
  const containsPaintDeclaration = rule.nodes.some(
    node => node.type === 'decl' && ['background', 'border-radius', 'box-shadow'].includes(node.prop),
  )
  if (containsPaintDeclaration) {
    sceneReadablePaintRules.push(rule)
  }
})

function normalizeSelector(selector: string): string {
  return selector.replace(/["']/g, '').replace(/\s+/g, ' ').trim()
}

function classesIn(selector: string): string[] {
  return [...selector.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map(match => match[1]!)
}

const originalElectronApi = Object.getOwnPropertyDescriptor(window, 'electronAPI')
let recentWrapper: ReturnType<typeof shallowMount> | undefined

afterEach(() => {
  recentWrapper?.unmount()
  recentWrapper = undefined
  vi.restoreAllMocks()
  if (originalElectronApi) Object.defineProperty(window, 'electronAPI', originalElectronApi)
  else Reflect.deleteProperty(window, 'electronAPI')
})

describe('AppPageHeader bundled-scene readable paint', () => {
  it('compiles scoped paint only for opt-in title and description text under frosted built-in A/B/D scenes', () => {
    const basePaintRules = sceneReadablePaintRules.filter(rule => rule.nodes.some(
      node => node.type === 'decl' && node.prop === 'background' && node.value === 'var(--bg-card)',
    ))
    const moduleResetRules = sceneReadablePaintRules.filter(rule => rule.nodes.some(
      node => node.type === 'decl' && node.prop === 'background' && node.value === 'transparent',
    ))
    expect(sceneReadablePaintRules).toHaveLength(2)
    expect(basePaintRules).toHaveLength(1)
    expect(moduleResetRules).toHaveLength(1)
    const paintRule = basePaintRules[0]!
    expect(paintRule.selectors).toHaveLength(2)

    const normalized = paintRule.selectors.map(normalizeSelector)
    const expectedTargets = ['app-page-header__title-text', 'app-page-header__desc-text']
    const actualTargets: string[] = []
    for (const selector of normalized) {
      const modifier = '.app-page-header--scene-readable'
      const modifierStart = selector.indexOf(modifier)
      if (modifierStart < 0) throw new Error('Compiled paint selector is missing its local modifier')

      const rootSelector = selector.slice(0, modifierStart).trim()
      const localSelector = selector.slice(modifierStart)
      expect(rootSelector).toContain(':root')
      expect(rootSelector).toContain('[data-surface-material=frosted]')
      expect(rootSelector).toContain('[data-background-source=theme]')
      expect([...rootSelector.matchAll(/\[data-theme=([^\]]+)\]/g)].map(match => match[1]).sort()).toEqual(['a', 'b', 'd'])
      expect(rootSelector).not.toContain('[data-v-recent-header-readable-paint]')
      expect(selector).not.toContain('data-color-scheme')

      const target = expectedTargets.find(className => localSelector.startsWith(`${modifier} .${className}`))
      if (!target) throw new Error('Compiled paint selector does not target an approved text span')
      actualTargets.push(target)
      expect(localSelector).toBe(`${modifier} .${target}[data-v-recent-header-readable-paint]`)
      expect(selector.match(/\[data-v-recent-header-readable-paint\]/g)).toHaveLength(1)
      expect(classesIn(selector).sort()).toEqual([modifier.slice(1), target].sort())
    }

    expect(actualTargets.sort()).toEqual(expectedTargets.sort())

    const declarations = paintRule.nodes
      .filter((node): node is Declaration => node.type === 'decl')
      .map(declaration => [declaration.prop, declaration.value])
    expect(declarations).toEqual([
      ['background', 'var(--bg-card)'],
      ['border-radius', 'var(--radius-sm)'],
      ['box-shadow', '0 0 0 2px var(--bg-card)'],
    ])

    const moduleResetRule = moduleResetRules[0]!
    expect(moduleResetRule.selectors).toHaveLength(2)
    const moduleSelectors = moduleResetRule.selectors.map(normalizeSelector)
    const schemes = moduleSelectors.map(selector => {
      expect(selector).toContain(':root[data-theme=b]')
      expect(selector).toContain('[data-reading-surface=module]')
      expect(selector).toContain('.app-page-header--scene-readable')
      expect(selector).not.toContain('data-surface-material')
      expect(selector).not.toContain('data-background-source')
      expect(selector).toContain('data-v-recent-header-readable-paint')
      expect(classesIn(selector).filter(className => className === 'app-page-header__title-text' || className === 'app-page-header__desc-text').sort())
        .toEqual(expectedTargets.sort())
      const scheme = selector.match(/\[data-color-scheme=(light|dark)\]/)?.[1]
      if (!scheme) throw new Error('B module reset selector is missing its light/dark scheme')
      return scheme
    })
    expect(schemes.sort()).toEqual(['dark', 'light'])
    const moduleResetDeclarations = moduleResetRule.nodes
      .filter((node): node is Declaration => node.type === 'decl')
      .map(declaration => [declaration.prop, declaration.value])
    expect(moduleResetDeclarations).toEqual([
      ['background', 'transparent'],
      ['border-radius', '0'],
      ['box-shadow', 'none'],
    ])
  })

  it('RecentView explicitly enables scene readability on its real AppPageHeader consumer', async () => {
    const api = {
      activityQuery: vi.fn(async () => ({ ok: true, data: [] })),
      sqliteGetPageData: vi.fn(async () => ({ ok: true, data: [] })),
    }
    Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: RecentView }],
    })
    await router.push('/')

    const wrapper = shallowMount(RecentView, {
      global: {
        plugins: [i18n, router],
        stubs: { AppPageHeader: false },
      },
    })
    recentWrapper = wrapper
    await flushPromises()

    const header = wrapper.findComponent(AppPageHeader)
    expect(header.exists()).toBe(true)
    expect(header.props('sceneReadable')).toBe(true)
    expect(header.classes()).toContain('app-page-header--scene-readable')
    expect(api.activityQuery).toHaveBeenCalled()
  })
})
