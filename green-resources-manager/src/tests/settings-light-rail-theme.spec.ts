import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileStyle, parse } from '@vue/compiler-sfc'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { compile as compileSass } from 'sass'
import { afterEach, describe, expect, it, vi } from 'vitest'

type ScopedComponent = {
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
const shellViewPath = resolve(process.cwd(), 'src/components/ui-shell/AdaptiveWorkspaceShell.vue')
const shellStylePath = resolve(process.cwd(), 'src/styles/components/adaptive-workspace-shell.scss')
const themeStylePath = resolve(process.cwd(), 'src/styles/themes/abd.css')
const mountedWrappers: VueWrapper[] = []
let resetManagers: (() => void) | undefined
const originalTheme = document.documentElement.getAttribute('data-theme')

function installProductionStyleFixture(settingsScopeId: string, shellScopeId: string): { element: HTMLStyleElement; pageCss: string; shellCss: string } {
  const parsedSettings = parse(readFileSync(settingsViewPath, 'utf8'), { filename: settingsViewPath })
  if (parsedSettings.errors.length > 0) throw new Error('Unable to parse SettingsView.vue styles')

  const scopedPageStyle = parsedSettings.descriptor.styles.find(style => style.scoped)
  if (!scopedPageStyle) throw new Error('SettingsView.vue scoped stylesheet is missing')

  const compiledPageStyle = compileStyle({
    filename: settingsViewPath,
    id: settingsScopeId,
    source: scopedPageStyle.content,
    scoped: true,
  })
  if (compiledPageStyle.errors.length > 0) throw new Error('Unable to compile SettingsView.vue styles')

  const compiledShellCss = compileSass(shellStylePath).css
  const compiledShellStyle = compileStyle({
    filename: shellViewPath,
    id: shellScopeId,
    source: compiledShellCss,
    scoped: true,
  })
  if (compiledShellStyle.errors.length > 0) throw new Error('Unable to compile AdaptiveWorkspaceShell styles')

  const style = document.createElement('style')
  style.dataset.settingsLightRailFixture = 'true'
  style.textContent = [readFileSync(themeStylePath, 'utf8'), compiledShellStyle.code, compiledPageStyle.code].join('\n')
  document.head.append(style)
  return { element: style, pageCss: compiledPageStyle.code, shellCss: compiledShellStyle.code }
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

  const SettingsView = (await import('../pages/SettingsView.vue')).default as ScopedComponent
  const AdaptiveWorkspaceShell = (await import('../components/ui-shell/AdaptiveWorkspaceShell.vue')).default as ScopedComponent
  if (!SettingsView.__scopeId || !AdaptiveWorkspaceShell.__scopeId) {
    throw new Error('SettingsView or AdaptiveWorkspaceShell scoped style id is missing')
  }
  const compiledStyles = installProductionStyleFixture(SettingsView.__scopeId, AdaptiveWorkspaceShell.__scopeId)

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
  return { wrapper, ...compiledStyles, settingsScopeId: SettingsView.__scopeId }
}

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) wrapper.unmount()
  document.head.querySelectorAll('style[data-settings-light-rail-fixture="true"]').forEach(style => style.remove())
  document.body.innerHTML = ''
  delete (window as any).electronAPI
  vi.restoreAllMocks()
  resetManagers?.()
  resetManagers = undefined
  if (originalTheme === null) document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', originalTheme)
})

describe('SettingsView light category rail', () => {
  it('keeps the real left panel on each A/B/D page surface instead of the shared dark sidebar token', async () => {
    const { wrapper, pageCss, shellCss, settingsScopeId } = await mountSettings()
    const shell = wrapper.get('.adaptive-workspace-shell').element as HTMLElement
    const panel = wrapper.get('.adaptive-workspace-shell__panel--left').element as HTMLElement
    expect(shell.classList.contains('settings-workspace')).toBe(true)
    expect(panel.matches('.adaptive-workspace-shell__panel--left')).toBe(true)
    expect(shellCss.includes('--workspace-glass-strong: color-mix(in srgb, var(--bg-sidebar) 78%, transparent)'), 'compiled shared shell still supplies the dark fallback').toBe(true)

    const localPanelSelector = `.settings-workspace[${settingsScopeId}] .adaptive-workspace-shell__panel--left`
    expect(pageCss.includes(localPanelSelector), 'compiled SettingsView CSS must scope the rail override to its own shell').toBe(true)
    expect(pageCss.includes('background: var(--settings-rail-surface)')).toBe(true)
    expect(pageCss.includes('--settings-rail-surface:')).toBe(true)
    expect(pageCss.includes('var(--bg-sidebar)'), 'SettingsView must not restore the shared dark sidebar material').toBe(false)
    for (const theme of ['a', 'b', 'd']) {
      const localThemeRule = new RegExp(`\\[data-theme=["']?${theme}["']?\\]\\s+\\.settings-workspace(?:\\[${settingsScopeId}\\])?`)
      expect(localThemeRule.test(pageCss), `compiled ${theme.toUpperCase()} rail material must be page-local`).toBe(true)
    }
    expect(pageCss.includes('color-mix(in srgb, var(--bg-card) 82%, transparent)')).toBe(true)
    expect(pageCss.includes('--settings-rail-surface: var(--bg-card)')).toBe(true)
    expect(pageCss.includes('color-mix(in srgb, var(--bg-page) 76%, var(--bg-card))')).toBe(true)
  })

  it('keeps category selection, keyboard focus, and long names usable on the light rail', async () => {
    const { wrapper, pageCss, settingsScopeId } = await mountSettings()
    const nav = wrapper.get('.settings-category-rail').element
    const buttons = Array.from(nav.querySelectorAll<HTMLButtonElement>('button.settings-category'))
    expect(buttons.length).toBeGreaterThan(1)

    const selected = buttons.find(button => button.classList.contains('settings-category--active'))!
    expect(selected.getAttribute('aria-current')).toBe('page')

    const nextCategory = buttons.find(button => button !== selected)!
    const label = nextCategory.querySelector('.settings-category__label') as HTMLElement
    const expectedCategoryTitle = label.textContent?.trim()
    label.textContent = 'Manage library appearance, media defaults, imports, and custom resource pages'
    const labelStyle = window.getComputedStyle(label)
    expect(label.textContent).toContain('custom resource pages')
    expect(labelStyle.minWidth).toBe('0')
    expect(labelStyle.whiteSpace).toBe('normal')
    expect(labelStyle.overflowWrap).toBe('anywhere')
    expect(window.getComputedStyle(nextCategory).minHeight).toBe('48px')
    expect(pageCss.includes(`.settings-category[${settingsScopeId}]:focus-visible`)).toBe(true)
    expect(pageCss.includes('outline: 2px solid var(--color-primary)')).toBe(true)

    nextCategory.focus()
    expect(document.activeElement).toBe(nextCategory)

    nextCategory.click()
    await wrapper.vm.$nextTick()
    expect(nextCategory.classList.contains('settings-category--active')).toBe(true)
    expect(nextCategory.getAttribute('aria-current')).toBe('page')
    expect(wrapper.get('.settings-main__heading h2').text()).toBe(expectedCategoryTitle)
  })
})
