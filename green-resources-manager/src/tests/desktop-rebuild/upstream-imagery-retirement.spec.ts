import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import FunBusinessCard from '../../fun-ui/data-display/BusinessCard/FunBusinessCard.vue'
import { applyCoverFallback, NEUTRAL_GENERIC_COVER } from '../../utils/coverFallback'
import { resolveThemeCover } from '../../utils/themeRuntime'

const root = process.cwd()
const retired = [
  ...['audio', 'game', 'image', 'novel', 'video', 'web'].map(type => `default-${type}.png`),
  'imgs/名片 - 正面.png', 'imgs/名片 - 背面.png', 'imgs/pets/仓鼠娘.png',
  ...Array.from({ length: 7 }, (_, index) => `imgs/games-sponsor/${index + 1}.jpg`),
]
const retiredEngineIcons = [
  'default', 'bakin', 'flash', 'godot', 'java', 'krkr', 'pixel', 'python', 'renpy',
  'rm2k', 'rmmv', 'rmmz', 'rmva', 'rmvx', 'rmxp', 'srpg', 'tybuilder', 'tyscript',
  'unity', 'unreal', 'wolf',
].map(engine => `icon/engine/${engine}.png`)
function walk(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'tests' || entry.name === 'third-party') return []
    const path = join(directory, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}
function checkPayload(directory: string) {
  const files = walk(directory).map(path => path.split('\\').join('/'))
  for (const path of retired) expect(files.filter(file => file.endsWith('/' + path)), path).toEqual([])
  for (const path of ['cover-placeholder.svg', 'pet-placeholder.svg']) {
    expect(existsSync(join(directory, path))).toBe(true)
  }
}

describe('confirmed original-author image retirement', () => {
  it('excludes all retired images from the public payload', () => {
    checkPayload(resolve(root, 'public'))
    for (const name of ['cover-placeholder.svg', 'pet-placeholder.svg']) {
      const source = readFileSync(resolve(root, 'public', name), 'utf8')
      expect(source).toContain('<svg')
      expect(source).not.toMatch(/<image|<script|href=|url\(/i)
    }
  })
  it('contains no executable retired image references', () => {
    for (const path of ['src', 'electron', 'public/html', 'configs'].flatMap(dir => walk(resolve(root, dir)))) {
      if (!/\.(?:vue|ts|js|cjs|html|json|css|scss)$/.test(path)) continue
      const source = readFileSync(path, 'utf8')
      for (const retiredPath of [...retired, ...retiredEngineIcons]) {
        for (const quote of ["'", '"', '`']) expect(source, path).not.toContain(retiredPath + quote)
      }
    }
    const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
    expect(manifest.build.files).not.toContain('public/default-*.png')
    expect(manifest.build.files).toContain('!dist/default-{audio,game,image,novel,video,web}.png')
    expect(manifest.build.files).toContain('!dist/icon/engine/**/*')
    expect(manifest.build.files).toContain('public/cover-placeholder.svg')
    expect(manifest.build.files).toContain('public/pet-placeholder.svg')
  })
  it('preserves theme covers and keeps fallback finite without changing user data', () => {
    for (const themeId of ['a', 'b', 'd']) {
      const themeCover = resolveThemeCover('manga', { themeId })
      expect(themeCover).toBe(`themes/${themeId}/covers/manga.svg`)
      expect(existsSync(resolve(root, 'public', themeCover))).toBe(true)
      const resource = { coverPath: 'file:///user-chosen.png' }
      const image = document.createElement('img')
      image.src = resource.coverPath
      applyCoverFallback(image, { themeCoverPath: themeCover })
      expect(image.getAttribute('src')).toBe(themeCover)
      applyCoverFallback(image, { themeCoverPath: themeCover })
      expect(image.getAttribute('src')).toBe(NEUTRAL_GENERIC_COVER)
      applyCoverFallback(image, { themeCoverPath: themeCover })
      expect(image.getAttribute('src')).toBeNull()
      expect(image.dataset.coverFallbackStep).toBe('end')
      expect(resource.coverPath).toBe('file:///user-chosen.png')
    }
  })
  it('preserves the Tianai sprite outside confirmed retirement', () => {
    expect(existsSync(resolve(root, 'public/imgs/pets/tianai-xing/spritesheet.webp'))).toBe(true)
    const pet = readFileSync(resolve(root, 'src/components/pet/PetView.vue'), 'utf8')
    expect(pet).toContain('fallback-src="./pet-placeholder.svg"')
  })
  it('keeps business-card caller images without supplying original-author defaults', () => {
    const empty = mount(FunBusinessCard)
    expect(empty.findAll('img')).toHaveLength(0)
    empty.unmount()
    const custom = mount(FunBusinessCard, { props: { frontImage: 'file:///front.png', backImage: 'file:///back.png' } })
    expect(custom.findAll('img').map(image => image.attributes('src'))).toEqual(['file:///front.png', 'file:///back.png'])
    custom.unmount()
  })
})

// Explicitly skipped until a real build exists; source checks are not bundle proof.
describe.skipIf(!existsSync(resolve(root, 'dist/index.html')))('built original-author image retirement', () => {
  it('contains no retired artwork or executable path references', () => {
    const retiredPaths = [...retired, ...retiredEngineIcons]
    checkPayload(resolve(root, 'dist'))
    for (const path of walk(resolve(root, 'dist')).filter(path => /\.(?:js|html|css)$/.test(path))) {
      const source = readFileSync(path, 'utf8')
      for (const retiredPath of retiredPaths) expect(source, path).not.toContain(retiredPath)
    }
  })
})
