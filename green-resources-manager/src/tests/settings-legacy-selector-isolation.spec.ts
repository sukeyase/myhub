import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { compileString as compileSass } from 'sass'
import { afterEach, describe, expect, it, vi } from 'vitest'

type SettingsComponent = {
  __scopeId?: string
}

class MemorySettingsStore {
  data: Record<string, any> = {}

  load(): Record<string, any> {
    return JSON.parse(JSON.stringify(this.data))
  }

  save(settings: Record<string, any>): boolean {
    this.data = JSON.parse(JSON.stringify(settings))
    return true
  }
}

const settingsViewPath = resolve(process.cwd(), 'src/pages/SettingsView.vue')
const layoutStylePaths = [
  resolve(process.cwd(), 'src/styles/layout/sidebar.scss'),
  resolve(process.cwd(), 'src/styles/layout/main-content.scss'),
]
const mountedWrappers: VueWrapper[] = []
let resetManagers: (() => void) | undefined

function installProductionStyleFixture(scopeId: string): HTMLStyleElement {
  const parsed = parse(readFileSync(settingsViewPath, 'utf8'), { filename: settingsViewPath })
  if (parsed.errors.length > 0) throw new Error('Unable to parse SettingsView.vue scoped styles')

  const scopedStyle = parsed.descriptor.styles.find(style => style.scoped)
  if (!scopedStyle) throw new Error('SettingsView.vue scoped stylesheet is missing')

  const compiledPageStyle = compileStyle({
    filename: settingsViewPath,
    id: scopeId,
    source: scopedStyle.content,
    scoped: true,
  })
  if (compiledPageStyle.errors.length > 0) throw new Error('Unable to compile SettingsView.vue scoped styles')

  const style = document.createElement('style')
  style.dataset.settingsLegacySelectorFixture = 'true'
  style.textContent = [
    ...layoutStylePaths.map(path => compileSass(
      `:where(.plugin-view-body) {\n${readFileSync(path, 'utf8')}\n}`,
      { url: pathToFileURL(path) },
    ).css),
    compiledPageStyle.code,
  ].join('\n')
  document.head.append(style)
  return style
}

function createLegacyControls() {
  const root = document.createElement('div')
  root.className = 'plugin-view-body'
  const contentHeader = document.createElement('div')
  const activeNavItem = document.createElement('div')
  const navIcon = document.createElement('span')
  const sidebarHeader = document.createElement('div')

  contentHeader.className = 'content-header'
  activeNavItem.className = 'nav-item active'
  navIcon.className = 'nav-icon'
  sidebarHeader.className = 'sidebar-header'
  root.append(contentHeader, activeNavItem, navIcon, sidebarHeader)
  document.body.append(root)

  return { root, contentHeader, activeNavItem, navIcon, sidebarHeader }
}

function installSettingsApi(): void {
  ;(window as any).electronAPI = {
    sqliteSaveSettings: vi.fn().mockResolvedValue({ ok: true }),
    sqliteGetSettings: vi.fn().mockResolvedValue({ ok: true, settings: { theme: 'auto' } }),
    sqliteGetUser: vi.fn().mockResolvedValue({ ok: true, user: { name: '' } }),
    getAppVersion: vi.fn().mockResolvedValue('0.0.0'),
    ensureDirectory: vi.fn().mockResolvedValue({ success: true }),
    readJsonFile: vi.fn().mockResolvedValue({ success: false }),
    writeJsonFile: vi.fn().mockResolvedValue({ success: true }),
    listFiles: vi.fn().mockResolvedValue({ success: true, files: [] }),
    getLanguage: vi.fn().mockReturnValue('zh-CN'),
    setLanguage: vi.fn(),
    platform: 'win32',
  }
}

async function mountSettings() {
  vi.resetModules()
  const locales = await import('../locales')
  const previousLanguage = locales.getCurrentLanguage()
  locales.setLanguage('zh-CN')

  const saveManager = (await import('../utils/SaveManager')).default
  const appearanceManager = (await import('../composables/useAppearance')).default
  const store = new MemorySettingsStore()
  store.save({ theme: 'auto', backgroundImagePath: '', recommendations: { enabled: true } })
  vi.spyOn(saveManager, 'loadSettings').mockImplementation(async () => store.load())
  vi.spyOn(saveManager, 'saveSettings').mockImplementation(async (settings: any) => store.save(settings))
  vi.spyOn(saveManager, 'setDataDirectory').mockReturnValue(true)
  vi.spyOn(saveManager, 'initialize').mockResolvedValue(true)
  ;(saveManager as any).__resetSettingsSaveStateForTest?.()
  ;(appearanceManager as any).__resetForTest?.()
  installSettingsApi()

  const SettingsView = (await import('../pages/SettingsView.vue')).default as SettingsComponent
  if (!SettingsView.__scopeId) throw new Error('SettingsView.vue scoped style id is missing')
  installProductionStyleFixture(SettingsView.__scopeId)

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', name: 'home', component: { template: '<div />' } }],
  })
  await router.push('/')
  await router.isReady()

  const wrapper = mount(SettingsView as any, {
    attachTo: document.body,
    global: { plugins: [router, locales.default as any] },
  })
  mountedWrappers.push(wrapper)
  await flushPromises()
  resetManagers = () => {
    ;(saveManager as any).__resetSettingsSaveStateForTest?.()
    ;(appearanceManager as any).__resetForTest?.()
    locales.setLanguage(previousLanguage)
  }
  return wrapper
}

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  document.head.querySelectorAll('style[data-settings-legacy-selector-fixture="true"]').forEach(style => style.remove())
  document.body.innerHTML = ''
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  resetManagers?.()
  resetManagers = undefined
})

describe('SettingsView legacy selector isolation', () => {
  it('keeps all four settings nodes outside legacy selectors and their leaked declarations', async () => {
    const wrapper = await mountSettings()
    const legacyControls = createLegacyControls()

    const settingsRail = wrapper.find('.settings-category-rail').element as HTMLElement
    const activeCategory = wrapper.find('.settings-category--active').element as HTMLElement
    const categoryIcon = activeCategory.querySelector('.settings-category__icon') as HTMLElement
    const contentHeader = wrapper.find('.settings-main__heading').element as HTMLElement

    const observations = {
      settingsNodesConnected: [
        settingsRail.isConnected,
        contentHeader.isConnected,
        activeCategory.isConnected,
        categoryIcon.isConnected,
      ],
      legacySelectorHits: [
        settingsRail.matches('.sidebar-header'),
        contentHeader.matches('.content-header'),
        activeCategory.matches('.nav-item'),
        categoryIcon.matches('.nav-icon'),
      ],
      settingsComputedStyles: {
        contentHeaderDisplay: window.getComputedStyle(contentHeader).display,
        activeCategoryShadow: window.getComputedStyle(activeCategory).boxShadow,
        categoryIconWidth: window.getComputedStyle(categoryIcon).width,
        settingsRailTextAlign: window.getComputedStyle(settingsRail).textAlign,
      },
      legacyControlStyles: {
        contentHeaderDisplay: window.getComputedStyle(legacyControls.contentHeader).display,
        activeNavShadow: window.getComputedStyle(legacyControls.activeNavItem).boxShadow,
        navIconWidth: window.getComputedStyle(legacyControls.navIcon).width,
        sidebarHeaderTextAlign: window.getComputedStyle(legacyControls.sidebarHeader).textAlign,
      },
    }

    expect(observations.settingsNodesConnected).toEqual([true, true, true, true])
    expect(observations.legacySelectorHits).toEqual([false, false, false, false])
    expect(settingsRail.matches('nav.settings-category-rail')).toBe(true)
    expect(contentHeader.matches('header.settings-main__heading')).toBe(true)
    expect(activeCategory.matches('button.settings-category--active')).toBe(true)
    expect(categoryIcon.matches('.settings-category__icon')).toBe(true)
    expect(observations.legacyControlStyles).toEqual({
      contentHeaderDisplay: 'grid',
      activeNavShadow: '',
      navIconWidth: '28px',
      sidebarHeaderTextAlign: 'center',
    })
    expect(observations.settingsComputedStyles.contentHeaderDisplay).not.toBe(
      observations.legacyControlStyles.contentHeaderDisplay,
    )
    expect(observations.settingsComputedStyles.activeCategoryShadow).not.toContain('inset 0 0 10px')
    expect(observations.settingsComputedStyles.categoryIconWidth).not.toBe(
      observations.legacyControlStyles.navIconWidth,
    )
    expect(observations.settingsComputedStyles.settingsRailTextAlign).not.toBe(
      observations.legacyControlStyles.sidebarHeaderTextAlign,
    )
    legacyControls.root.remove()
  })

  it('keeps the selected category and readable content heading in sync', async () => {
    const wrapper = await mountSettings()
    const settingsNav = wrapper.find('.settings-category-rail').element
    const contentHeader = wrapper.find('.settings-main__heading').element as HTMLElement
    const title = contentHeader.querySelector('h2') as HTMLElement
    const description = contentHeader.querySelector('p') as HTMLElement
    const initialSelection = settingsNav.querySelector('.settings-category--active') as HTMLElement

    expect(initialSelection.textContent?.trim()).not.toBe('')
    expect(initialSelection.getAttribute('aria-current')).toBe('page')
    expect(title.textContent?.trim()).toBe(initialSelection.textContent?.trim())
    expect(description.textContent?.trim()).not.toBe('')

    const nextCategory = Array.from(settingsNav.children).find(item => item !== initialSelection) as HTMLElement
    nextCategory.click()
    await wrapper.vm.$nextTick()

    const selectedCategory = settingsNav.querySelector('.settings-category--active') as HTMLElement
    expect(selectedCategory).toBe(nextCategory)
    expect(selectedCategory.textContent?.trim()).not.toBe('')
    expect(selectedCategory.getAttribute('aria-current')).toBe('page')
    expect(title.textContent?.trim()).toBe(selectedCategory.textContent?.trim())
    expect(description.textContent?.trim()).not.toBe('')
  })
})
