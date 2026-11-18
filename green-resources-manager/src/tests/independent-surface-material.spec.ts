import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { compileString } from 'sass'
import { parse } from 'postcss'
import appearanceManager from '../composables/useAppearance'
import GeneralSettings from '../components/settings/GeneralSettings.vue'
import SettingsView from '../pages/SettingsView.vue'
import {
  applyAppearancePath, buildResetAppearanceSettings, DEFAULT_BACKGROUND,
  migrateAppearance, normalizeAppearance, resolveSurfaceMaterial, syncLegacyProjection,
} from '../models/appearance'

beforeEach(() => {
  appearanceManager.__resetForTest()
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() } as any)
})
afterEach(() => {
  appearanceManager.__resetForTest()
  vi.restoreAllMocks()
  document.documentElement.removeAttribute('data-surface-material')
})

describe('independent persisted surface material', () => {
  it.each(['a', 'auto', 'b', 'd'])('keeps missing legacy %s preference without inventing an explicit choice', themeId => {
    const settings = migrateAppearance({ theme: themeId }).settings
    const appearance = normalizeAppearance(settings.appearance)
    expect(appearance).not.toHaveProperty('surfaceMaterial')
    expect(resolveSurfaceMaterial(appearance)).toBe(['a', 'auto'].includes(themeId) ? 'frosted' : 'ordinary')
  })

  it.each(['ordinary', 'frosted'] as const)('persists explicit %s through all packs and reinitialization', async surfaceMaterial => {
    let settings: Record<string, any> = { theme: 'a', appearance: normalizeAppearance({ themeId: 'a', background: { ...DEFAULT_BACKGROUND, source: 'user', path: '/pictures/custom.png' } }), untouched: 42 }
    const selection = applyAppearancePath(settings, 'appearance.surfaceMaterial', surfaceMaterial)
    expect(selection.ok).toBe(true)
    settings = selection.settings
    for (const themeId of ['a', 'b', 'd', 'auto']) {
      const change = applyAppearancePath(settings, 'appearance.themeId', themeId)
      expect(change.ok).toBe(true)
      settings = syncLegacyProjection(change.settings)
      appearanceManager.applyControlledSettings(settings)
      expect(document.documentElement.dataset.surfaceMaterial).toBe(surfaceMaterial)
      expect(document.documentElement.dataset.theme).toBe(themeId === 'auto' ? 'a' : themeId)
      expect(document.documentElement.dataset.backgroundSource).toBe('user')
      expect(settings.appearance.background.path).toBe('/pictures/custom.png')
      expect(settings.untouched).toBe(42)
      appearanceManager.__resetForTest()
      const loaded = await appearanceManager.init({ loader: async () => JSON.parse(JSON.stringify(settings)), saver: async () => true })
      expect(loaded.appearance.surfaceMaterial).toBe(surfaceMaterial)
      expect(document.documentElement.dataset.surfaceMaterial).toBe(surfaceMaterial)
    }
  })

  it('rejects invalid writes and resets with the existing appearance owner', () => {
    const settings = { appearance: normalizeAppearance({ themeId: 'd', surfaceMaterial: 'frosted' }) }
    expect(applyAppearancePath(settings, 'appearance.surfaceMaterial', 'transparent').ok).toBe(false)
    expect(settings.appearance.surfaceMaterial).toBe('frosted')
    expect(normalizeAppearance({ themeId: 'b', surfaceMaterial: true })).not.toHaveProperty('surfaceMaterial')
    const reset = buildResetAppearanceSettings(settings)
    expect(reset.appearance).not.toHaveProperty('surfaceMaterial')
    appearanceManager.applyControlledSettings(reset)
    expect(document.documentElement.dataset.surfaceMaterial).toBe('frosted')
  })

  it('routes the accessible toggle through the existing controlled settings writer', () => {
    const updateSetting = vi.fn()
    const context = { canAdmitGeneralSettingsIntent: () => true, updateSetting }
    GeneralSettings.methods!.onSurfaceMaterialChange.call(context, true)
    GeneralSettings.methods!.onSurfaceMaterialChange.call(context, false)
    expect(updateSetting.mock.calls).toEqual([['appearance.surfaceMaterial', 'frosted'], ['appearance.surfaceMaterial', 'ordinary']])
    GeneralSettings.methods!.onSurfaceMaterialChange.call({ ...context, canAdmitGeneralSettingsIntent: () => false }, true)
    expect(updateSetting).toHaveBeenCalledTimes(2)
    const updateAppearancePath = vi.fn()
    SettingsView.methods!.handleSettingUpdate.call({ settingsViewAlive: true, settings: {}, updateAppearancePath }, { key: 'appearance.surfaceMaterial', value: 'ordinary' })
    expect(updateAppearancePath).toHaveBeenCalledWith('appearance.surfaceMaterial', 'ordinary')
    const source = readFileSync('src/components/settings/GeneralSettings.vue', 'utf8')
    expect(source).toContain(':model-value="frostedSurfacesEnabled"')
    for (const locale of ['en', 'ja', 'zh-CN', 'zh-TW']) {
      const messages = JSON.parse(readFileSync(`src/locales/${locale}/settings.json`, 'utf8'))
      expect(messages.surfaceMaterial.title).toBeTruthy()
      expect(messages.surfaceMaterial.description).toBeTruthy()
    }
  })

  it('keeps local glass tokens while leaving the scene and docked player unblurred', () => {
    const source = readFileSync('src/styles/components/surface-material.scss', 'utf8')
    const css = parse(compileString(source).css)
    css.walkDecls(decl => {
      expect(['filter', 'opacity', '--theme-background-image']).not.toContain(decl.prop)
    })
    expect(source).toContain('[data-theme="d"])[data-background-source="theme"]')
    expect(source).toContain('--surface-backdrop-filter: none')
    expect(source).toContain('--surface-backdrop-filter: blur(12px)')
    let bottom: Record<string, string> = {}
    css.walkRules(rule => {
      if (rule.selector === ':root[data-surface-material] .global-audio-player:not(.global-audio-player--compact)') {
        rule.walkDecls(decl => { bottom[decl.prop] = decl.value })
      }
    })
    expect(bottom).toMatchObject({ background: 'var(--surface-content-background)', 'backdrop-filter': 'none', '-webkit-backdrop-filter': 'none' })
    expect(readFileSync('src/main.scss', 'utf8')).toContain("@import './styles/components/surface-material'")
  })
})
