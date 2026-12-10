// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import i18n from '../locales'
import { mainRendererCspDevPlugin } from '../../vite.config'

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

function parsePolicy(html: string): Record<string, string[]> {
  const match = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)
  if (!match) throw new Error('main renderer CSP meta tag is missing')
  return Object.fromEntries(match[1].split(';').map(part => {
    const [name, ...sources] = part.trim().split(/\s+/)
    return [name, sources]
  }))
}

function readMainPolicy(): Record<string, string[]> {
  return parsePolicy(read('index.html'))
}

describe('main renderer Content Security Policy', () => {
  it('restricts executable content while preserving current local and external cover sources', () => {
    const policy = readMainPolicy()
    expect(policy['default-src']).toEqual(["'self'"])
    expect(policy['base-uri']).toEqual(["'self'"])
    expect(policy['object-src']).toEqual(["'none'"])
    expect(policy['script-src']).toEqual(["'self'", 'blob:'])
    expect(policy['script-src-attr']).toEqual(["'none'"])
    expect(policy['form-action']).toEqual(["'self'"])

    expect(policy['img-src']).toEqual(expect.arrayContaining(['file:', 'data:', 'blob:', 'archive:', 'custom-cover:', 'http:', 'https:']))
    expect(policy['media-src']).toEqual(expect.arrayContaining(['file:', 'data:', 'blob:', 'custom-cover:', 'http:', 'https:']))
    expect(policy['font-src']).toEqual(expect.arrayContaining(["'self'", 'data:', 'blob:']))
    expect(policy['worker-src']).toEqual(expect.arrayContaining(["'self'", 'blob:', 'file:']))
    expect(policy['frame-src']).toEqual(expect.arrayContaining(["'self'", 'blob:', 'file:']))
    expect(policy['style-src']).toEqual(expect.arrayContaining(["'self'", "'unsafe-inline'", 'blob:']))
  })

  it('keeps normal Chinese, English and interpolated translations available without unsafe-eval', () => {
    const previousLocale = i18n.global.locale.value
    try {
      i18n.global.locale.value = 'zh-CN'
      expect(i18n.global.t('app.initializing')).toBe('正在初始化应用...')
      i18n.global.locale.value = 'en'
      expect(i18n.global.t('app.initializing')).toBe('Initializing application...')
      expect(i18n.global.t('search.conditionBar.removeCategory', { name: 'Owned fixture' }))
        .toBe('Remove category Owned fixture')
    } finally {
      i18n.global.locale.value = previousLocale
    }

    const config = read('vite.config.js')
    expect(config).toContain('__INTLIFY_JIT_COMPILATION__: true')
    expect(readMainPolicy()['script-src']).not.toContain("'unsafe-eval'")
  })

  it('loads enabled local plugin code through a revocable blob script rather than eval', () => {
    const pluginManager = read('src/utils/PluginManager.ts')
    expect(pluginManager).not.toContain('new Function')
    expect(pluginManager).toContain('URL.createObjectURL(new Blob(')
    expect(pluginManager).toContain('URL.revokeObjectURL(scriptUrl)')
  })

  it('adds local HMR sockets only to the development main entry', () => {
    const config = read('vite.config.js')
    expect(config).toContain("name: 'myhub-main-renderer-csp-dev-hmr'")
    expect(config).toContain('if (!context.server || resolve(context.filename || \'\') !== mainHtmlPath) return html')
    expect(config).toContain('ws://localhost:5173')
    expect(config).toContain('ws://127.0.0.1:5173')

    expect(read('pet.html')).not.toContain('Content-Security-Policy')
    expect(read('public/html/video-player.html')).toContain(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src file:; base-uri 'none'; form-action 'none'">`,
    )
  })

  it('adds the preview scheme to dev img-src only, leaving release CSP unchanged', () => {
    const html = read('index.html')
    const indexPath = join(process.cwd(), 'index.html')
    const transform = mainRendererCspDevPlugin().transformIndexHtml.handler
    const developmentHtml = transform(html, { server: {}, filename: indexPath })
    const nonDevelopmentHtml = transform(html, { filename: indexPath })
    const otherDevEntryHtml = transform(html, { server: {}, filename: join(process.cwd(), 'pet.html') })
    const developmentPolicy = parsePolicy(developmentHtml)

    expect(developmentPolicy['img-src']).toContain('myhub-preview:')
    expect(developmentPolicy['script-src']).not.toContain('myhub-preview:')
    expect(parsePolicy(nonDevelopmentHtml)).toEqual(readMainPolicy())
    expect(otherDevEntryHtml).toBe(html)
    expect(readMainPolicy()['img-src']).not.toContain('myhub-preview:')
  })
})
