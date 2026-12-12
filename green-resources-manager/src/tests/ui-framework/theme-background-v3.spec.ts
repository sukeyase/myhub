import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { hasThemeAsset } from '../../utils/themeAssetIndex'
import { resolveRuntimeCharacterPanel, resolveRuntimeThemeBackground, resolveThemeAssetPath } from '../../utils/themeRuntime'

describe('versioned integrated theme artwork', () => {
  it.each(['zh-CN', 'zh-TW', 'en', 'ja'])('%s labels preserve IDs and expose canonical character names', locale => {
    const settings = JSON.parse(readFileSync(`src/locales/${locale}/settings.json`, 'utf8'))
    expect(settings.theme.a).toBe('A · 绯雪')
    expect(settings.theme.b).toBe('B · 日代千鹤')
    expect(settings.theme.d).toBe('D · 马剃天爱星')
  })

  it.each(['a', 'b', 'd'] as const)('%s resolves both indexed HD WebP variants and retains legacy artwork', pack => {
    const manifest = JSON.parse(readFileSync(`public/themes/${pack}/manifest.json`, 'utf8'))
    for (const dark of [false, true]) {
      const file = manifest.activeBackgrounds[dark ? 'dark' : 'light']
      const path = `themes/${pack}/${file}`
      expect(resolveRuntimeThemeBackground(pack, dark)).toContain(`/${path}`)
      expect(hasThemeAsset(path)).toBe(true)
      expect(resolveThemeAssetPath(pack, 'raster', file.slice('raster/'.length, -'.webp'.length))).toBe(path)
      const webp = readFileSync(`public/${path}`)
      expect(webp.toString('ascii', 0, 4)).toBe('RIFF')
      expect(webp.toString('ascii', 8, 16)).toBe('WEBPVP8 ')
      expect(webp.readUIntLE(23, 3)).toBe(0x2a019d)
      expect(webp.readUInt16LE(26) & 0x3fff).toBe(2560)
      expect(webp.readUInt16LE(28) & 0x3fff).toBe(1440)
      const legacyFile = pack === 'd'
        ? `widescreen-integrated-${dark ? 'night' : 'day'}-v3.png`
        : `widescreen-character-${dark ? 'night' : 'day'}-v5.png`
      const legacy = readFileSync(`public/themes/${pack}/raster/${legacyFile}`)
      expect(legacy.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      expect(legacy.readUInt32BE(16)).toBe(1672)
      expect(legacy.readUInt32BE(20)).toBe(941)
      expect(resolveRuntimeCharacterPanel(pack, dark)).toBeNull()
      expect(resolveRuntimeThemeBackground(pack, dark, 'ordinary')).toContain(`/${path}`)
      expect(resolveRuntimeThemeBackground(pack, dark, 'frosted')).toContain(`/${path}`)
      expect(resolveRuntimeThemeBackground(pack, dark, 'ordinary')).toBe(resolveRuntimeThemeBackground(pack, dark, 'frosted'))
    }
    expect(manifest.activeBackgrounds.revision).toBe(6)
    expect(manifest.activeBackgrounds.characterIntegrated).toBe(true)
    if (pack !== 'd') {
      expect(manifest.activeBackgrounds.characterName).toBe(pack === 'a' ? '绯雪' : '日代千鹤')
      expect(manifest.activeBackgrounds.referenceProvenance.commit).toBe('50d4109688d3442aa4791fc2b1d7047f2b4b8fca')
      expect(manifest.activeBackgrounds.referenceProvenance.status).toContain('not previously runtime-approved')
      for (const mode of ['light', 'dark']) {
        expect(hasThemeAsset(`themes/${pack}/raster/widescreen-edge-${mode}-v3.png`)).toBe(false)
        expect(resolveThemeAssetPath(pack, 'raster', `widescreen-edge-${mode}-v3`)).toBeNull()
      }
      expect(manifest).not.toHaveProperty('supersededBackgroundCandidates')
    }
    expect(hasThemeAsset(`themes/${pack}/raster/widescreen-dark.png`)).toBe(true)
    expect(resolveThemeAssetPath(pack, 'raster', '../escape')).toBeNull()
  })
  it('keeps D legacy portraits addressable without drawing either over the integrated scene', () => {
    for (const key of ['right-character-panel-v2', 'character-panel-night']) {
      expect(resolveThemeAssetPath('d', 'raster', key)).toBe(`themes/d/raster/${key}.png`)
    }
    expect(resolveRuntimeThemeBackground('custom', false)).toBeNull()
    expect(resolveRuntimeThemeBackground('../d', false)).toBeNull()
    expect(resolveRuntimeCharacterPanel('custom')).toBeNull()
  })
})
