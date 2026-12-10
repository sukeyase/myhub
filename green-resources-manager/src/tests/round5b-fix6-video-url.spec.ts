// @vitest-environment node
/**
 * Round 5B-Fix 6 — 视频页面规范 file URL 构造定向测试。
 *
 * 真实调用 buildVideoPageUrl（pathToFileURL + searchParams）、isAllowedVideoNavigation、
 * openVideoWindow（mock electron 捕获 loadURL 实参）。覆盖：
 *  - 构造结果必须是原生平台的规范 file URL（非手工拼接）；Windows 字面路径另行覆盖；
 *  - path/title 经 searchParams 设置，正确处理中文/空格/#/? 等字符；
 *  - 传给 loadURL 的同一个 URL 直接交给 isAllowedVideoNavigation 返回 true；
 *  - query/hash 不影响精确页面比较。
 * 全部使用内存 mock / 临时视频文件，不访问真实 SaveData / database.db。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { buildVideoPageUrl, isAllowedVideoNavigation } = require('../../electron/window/video-window')

const PAGE = join(tmpdir(), 'gr-video-页面 space', 'public', 'html', 'video-player.html')
const PAGE_URL = pathToFileURL(PAGE)

describe('Round 5B-Fix 6 — buildVideoPageUrl 规范 URL 构造', () => {
  it('pathToFileURL generates the exact native page URL', () => {
    const url = buildVideoPageUrl(PAGE, 'D:\\movies\\a.mp4', '播放器')
    expect(url.startsWith(PAGE_URL.href + '?')).toBe(true)
    expect(url).not.toMatch(/file:\/\/C:/)
    expect(url).toContain(PAGE_URL.href + '?')
  })

  it('中文 / 空格 / # / ? 等字符经 searchParams 正确编码', () => {
    const filePath = 'D:\\videos\\电影 第二部#special?part.mp4'
    const url = buildVideoPageUrl(PAGE, filePath, '标题 中文#x?y')
    const u = new URL(url)
    expect(u.searchParams.get('path')).toBe(filePath)
    expect(u.searchParams.get('title')).toBe('标题 中文#x?y')
    // 路径部分不受 query 影响（仍精确等于页面）
    expect(u.pathname).toBe(PAGE_URL.pathname)
  })

  it('query/hash 不影响精确页面比较：同一 URL 交给 isAllowedVideoNavigation 返回 true', () => {
    const filePath = 'D:\\videos\\电影 第二部.mp4'
    const url = buildVideoPageUrl(PAGE, filePath, '标题')
    expect(isAllowedVideoNavigation(url, PAGE)).toBe(true)
    expect(isAllowedVideoNavigation(`${url}#/jump`, PAGE)).toBe(true)
  })

  it('keeps a verified numeric bookmark in the trusted video page URL', () => {
    const url = buildVideoPageUrl(PAGE, 'D:\\movies\\a.mp4', '标题', { themePack: 'b', colorScheme: 'dark' }, 1250)
    const query = new URL(url).searchParams
    expect(query.get('bookmarkPositionMs')).toBe('1250')
    expect(query.get('theme')).toBe('b')
    expect(query.get('scheme')).toBe('dark')
    expect(isAllowedVideoNavigation(url, PAGE)).toBe(true)
  })

  it('编码后路径 / 逃逸仍被拒绝', () => {
    const base = PAGE_URL.href.slice(0, PAGE_URL.href.lastIndexOf('/') + 1)
    expect(isAllowedVideoNavigation(PAGE_URL.href, PAGE)).toBe(true)
    for (const target of [base + 'evil.html', base + '../html/video-player.html',
      base + '%2e%2e/html/video-player.html', base + '%5c..%5cvideo-player.html',
      PAGE_URL.href.replace('file:///', 'file://server/')]) {
      expect(isAllowedVideoNavigation(target, PAGE)).toBe(false)
    }
  })
})

describe('Round 5B-Fix 6 — openVideoWindow 传给 loadURL 的是规范 URL', () => {
  const origLoad = require('module')._load
  let loadUrls: string[] = []
  let instances: any[]

  beforeEach(() => {
    loadUrls = []
    instances = []
    require('module')._load = function (request: string, parent: any, isMain: boolean) {
      if (request === 'electron') {
        const mockBW = function (this: any, opts: any) {
          this.opts = opts
          this.isDestroyed = () => false
          this.id = 55001 + instances.length
          const listeners: Record<string, Function[]> = {}
          this.loadURL = (u: string) => { loadUrls.push(u); return Promise.resolve() }
          this.webContents = { id: this.id, isDestroyed: () => false, on: (e: string, f: Function) => { (listeners[e] ??= []).push(f) }, setWindowOpenHandler: () => {}, getURL: () => '' }
          this.on = (e: string, f: Function) => { (listeners[e] ??= []).push(f) }
          instances.push(this)
        }
        return { app: { getAppPath: () => process.cwd() }, BrowserWindow: mockBW }
      }
      return origLoad(request, parent, isMain)
    }
    delete require.cache[require.resolve('../../electron/window/video-window')]
    delete require.cache[require.resolve('../../electron/utils/validate-sender-frame')]
  })
  afterEach(() => { require('module')._load = origLoad; instances = [] })

  it('loadURL 实参为规范 file:/// URL，且可直接通过 isAllowedVideoNavigation 精确校验', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'r5bfix6-video-'))
    try {
      const v = join(tmp, '电影 第二部.mp4')
      writeFileSync(v, 'bytes')
      const { openVideoWindow, isAllowedVideoNavigation } = require('../../electron/window/video-window')
      const r = await openVideoWindow(v, { title: '播放标题' }, true)
      expect(r.success).toBe(true)
      expect(loadUrls).toHaveLength(1)
      const url = loadUrls[0]
      // 规范 file:/// 前缀（不是 file:// 后跟反斜杠路径）
      expect(url).toMatch(/^file:\/\/\//)
      expect(url).not.toContain('file://C:')
      // 页面路径精确（大小写不敏感 Windows）
      const PAGE_PATH = join(process.cwd(), 'public', 'html', 'video-player.html')
      expect(isAllowedVideoNavigation(url, PAGE_PATH)).toBe(true)
      // path 参数内容 = 视频文件路径
      const u = new URL(url)
      expect(decodeURIComponent(u.searchParams.get('path') || '')).toBe(v)
      const tw = require('../../electron/utils/trusted-webcontents')
      tw.clearTrustedWebContents()
    } finally { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 忽略 */ } }
  })
})
