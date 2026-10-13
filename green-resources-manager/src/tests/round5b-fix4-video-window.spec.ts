// @vitest-environment node
/**
 * Round 5B-Fix 4 — 视频窗口精确导航、生命周期与图标定向测试。
 *
 * 全部调用真实函数（isAllowedVideoNavigation / resolveVideoIconPath / openVideoWindow），
 * 禁止仅靠源码字符串断言。视频文件与数据目录均为临时目录，不访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { isAllowedVideoNavigation, resolveVideoIconPath } = require('../../electron/window/video-window')

const PAGE = 'C:\\app\\public\\html\\video-player.html'

describe('Round 5B-Fix 4 — isAllowedVideoNavigation 精确导航', () => {
  it('file:///C:/app/public/html/video-player.html?path=... → 允许（含 query）', () => {
    expect(isAllowedVideoNavigation('file:///C:/app/public/html/video-player.html?path=%2Fm%2Fv.mp4', PAGE)).toBe(true)
  })
  it('相同路径大小写差异 → Windows 下允许', () => {
    expect(isAllowedVideoNavigation('file:///C:/APP/PUBLIC/HTML/VIDEO-PLAYER.HTML', PAGE)).toBe(true)
  })
  it('C:\\... 绝对路径与 file URL 归一化后一致', () => {
    expect(isAllowedVideoNavigation('file:///C:/app/public/html/video-player.html', PAGE)).toBe(true)
  })
  it('其他目录同名 video-player.html → 拒绝', () => {
    expect(isAllowedVideoNavigation('file:///C:/evil/video-player.html', PAGE)).toBe(false)
  })
  it('https://example.com/video-player.html → 拒绝', () => {
    expect(isAllowedVideoNavigation('https://example.com/video-player.html', PAGE)).toBe(false)
  })
  it('file:///C:/app/public/html/video-player.html.evil → 拒绝', () => {
    expect(isAllowedVideoNavigation('file:///C:/app/public/html/video-player.html.evil', PAGE)).toBe(false)
  })
  it('URL 编码的 .. 逃逸 → 归一化后不等于真实路径 → 拒绝', () => {
    // %2e%2e 解码后 path.normalize 解析，归一化路径不等于 video-player.html
    expect(isAllowedVideoNavigation('file:///C:/app/public/html/%2e%2e/%2e%2e/evil.html', PAGE)).toBe(false)
  })
  it('任意 index.html / 目录级模糊 → 拒绝', () => {
    expect(isAllowedVideoNavigation('file:///C:/app/public/html/index.html', PAGE)).toBe(false)
    expect(isAllowedVideoNavigation('file:///C:/app/index.html', PAGE)).toBe(false)
  })
  it('data:/javascript: → 拒绝', () => {
    expect(isAllowedVideoNavigation('data:text/html,<script>alert(1)</script>', PAGE)).toBe(false)
    expect(isAllowedVideoNavigation('javascript:alert(1)', PAGE)).toBe(false)
  })
  it('非法 URL / 空 → 拒绝', () => {
    expect(isAllowedVideoNavigation('not-a-url', PAGE)).toBe(false)
    expect(isAllowedVideoNavigation('', PAGE)).toBe(false)
  })
})

describe('主页面 favicon file URL 路径', () => {
  it('相对 favicon 从 dist/index.html 解析到同目录 app-icon.ico', () => {
    const indexHtml = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
    const faviconHref = indexHtml.match(/<link\b[^>]*\brel="icon"[^>]*\bhref="([^"]+)"/i)?.[1]
    expect(faviconHref).toBe('./app-icon.ico')
    expect(new URL(faviconHref || '', 'file:///owned-fixture/dist/index.html').href).toBe(
      'file:///owned-fixture/dist/app-icon.ico'
    )
  })
})

describe('Round 5B-Fix 4 — resolveVideoIconPath 图标路径', () => {
  let tmp = ''
  let realIcon = ''
  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'r5bfix4-icon-'))
    realIcon = join(tmp, 'public', 'app-icon.ico')
    mkdirSync(join(tmp, 'public'), { recursive: true })
    writeFileSync(realIcon, 'ico')
  })
  afterEach(() => { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 忽略 */ } })

  it('开发环境：public/app-icon.ico 真实存在时使用该路径', () => {
    expect(resolveVideoIconPath(true, tmp)).toBe(realIcon)
  })
  it('开发环境：图标不存在时安全降级（返回空字符串）', () => {
    const emptyTmp = mkdtempSync(join(tmpdir(), 'r5bfix4-icon2-'))
    try {
      expect(resolveVideoIconPath(true, emptyTmp)).toBe('')
    } finally { try { rmSync(emptyTmp, { recursive: true, force: true }) } catch { /* 忽略 */ } }
  })
  it('生产环境：优先 Vite dist 根目录的 app-icon.ico', () => {
    const distRoot = join(tmp, 'dist')
    const distIcon = join(distRoot, 'app-icon.ico')
    mkdirSync(distRoot, { recursive: true })
    writeFileSync(distIcon, 'dist-app-icon')
    expect(resolveVideoIconPath(false, tmp)).toBe(distIcon)
  })

  it('生产环境：dist 缺失时回退到随包 public/app-icon.ico', () => {
    expect(resolveVideoIconPath(false, tmp)).toBe(realIcon)
  })

  it('生产环境：无新图标时返回空字符串，不回退到旧 butter 路径', () => {
    rmSync(realIcon)
    const legacyPaths = [
      join(tmp, 'dist', 'public', 'butter-icon.ico'),
      join(tmp, 'public', 'butter-icon.ico'),
      join(tmp, 'butter-icon.ico'),
    ]
    mkdirSync(join(tmp, 'dist', 'public'), { recursive: true })
    for (const legacyPath of legacyPaths) {
      writeFileSync(legacyPath, 'synthetic-legacy-icon')
    }

    expect(resolveVideoIconPath(false, tmp)).toBe('')
  })
})

// ===========================================================================
// 生命周期：mock electron 调用真实 openVideoWindow
// ===========================================================================
describe('Round 5B-Fix 4 — 视频窗口生命周期 cleanup', () => {
  const origLoad = require('module')._load
  let mockBW: any
  let createdOpts: any
  let loadResult: () => Promise<void>
  let trustedIds: () => number[]
  let instances: any[] = []

  beforeEach(() => {
    trustedIds = () => {
      const tw = require('../../electron/utils/trusted-webcontents')
      return tw.getTrustedWebContentsIds()
    }
    require('module')._load = function (request: string, parent: any, isMain: boolean) {
      if (request === 'electron') {
        mockBW = function (this: any, opts: any) {
          createdOpts = opts
          const listeners: Record<string, Function[]> = {}
          this.isDestroyed = () => false
          this.loadURL = (url: string) => loadResult()
          this.webContents = {
            id: 99123,
            isDestroyed: () => false,
            on: (e: string, f: Function) => { (listeners[e] ??= []).push(f) },
            setWindowOpenHandler: () => {},
            getURL: () => 'file:///C:/app/public/html/video-player.html',
          }
          this.on = (e: string, f: Function) => { (listeners[e] ??= []).push(f) }
          this.emit = (e: string) => { (listeners[e] || []).forEach((f: Function) => f()) }
          this._listeners = listeners
          this.close = () => this.emit('closed')
          instances.push(this)
        }
        return { app: { getAppPath: () => process.cwd() }, BrowserWindow: mockBW }
      }
      return origLoad(request, parent, isMain)
    }
    instances = []
    // 清除缓存，使 openVideoWindow 重新 require('electron') 时命中 mock
    delete require.cache[require.resolve('../../electron/window/video-window')]
    delete require.cache[require.resolve('../../electron/utils/validate-sender-frame')]
  })
  afterEach(() => { require('module')._load = origLoad; instances = [] })

  const makeVideo = () => {
    const tmp = mkdtempSync(join(tmpdir(), 'r5bfix4-video-'))
    const v = join(tmp, 'movie.mp4')
    writeFileSync(v, 'video-bytes')
    return { tmp, v }
  }

  it('成功创建：窗口创建、preload 注入、webSecurity:true、图标/导航白名单', async () => {
    const { tmp, v } = makeVideo()
    try {
      loadResult = async () => {}
      const { openVideoWindow, getAllVideoWindows } = require('../../electron/window/video-window')
      const r = await openVideoWindow(v, { title: 'T' }, true)
      expect(r.success).toBe(true)
      expect(createdOpts.webPreferences.webSecurity).toBe(true)
      expect(createdOpts.webPreferences.nodeIntegration).toBe(false)
      expect(createdOpts.webPreferences.contextIsolation).toBe(true)
      expect(createdOpts.webPreferences.preload).toContain('video-preload.js')
      // will-navigate 白名单已注册（loadURL 收到 file:// 视频播放器 URL）
      expect(trustedIds()).toContain(99123)
      expect(getAllVideoWindows().length).toBe(1)
    } finally { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 忽略 */ } }
  })

  it('loadURL 失败 → cleanup（数组清空 + 注销 trusted），不遗留引用', async () => {
    const { tmp, v } = makeVideo()
    try {
      loadResult = async () => { throw new Error('load failed') }
      const { openVideoWindow, getAllVideoWindows } = require('../../electron/window/video-window')
      const r = await openVideoWindow(v, {}, true)
      expect(r.success).toBe(false)
      expect(getAllVideoWindows().length).toBe(0)
      expect(trustedIds()).not.toContain(99123)
    } finally { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 忽略 */ } }
  })

  it('closed / destroyed 重复触发 cleanup 只执行一次（幂等）', async () => {
    const { tmp, v } = makeVideo()
    try {
      loadResult = async () => {}
      const { openVideoWindow, getAllVideoWindows } = require('../../electron/window/video-window')
      await openVideoWindow(v, {}, true)
      expect(getAllVideoWindows().length).toBe(1)
      // 同时触发 closed 与 destroyed（真实 Electron 可能都触发）——不得重复注销/数组重复移除
      const inst = instances[instances.length - 1]
      inst._listeners['closed'].forEach((f: Function) => f())
      inst._listeners['destroyed'].forEach((f: Function) => f())
      expect(getAllVideoWindows().length).toBe(0)
      expect(trustedIds()).not.toContain(99123)
    } finally { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 忽略 */ } }
  })
})

// Explicit Windows runtime for the existing drive-letter authorization fixtures.
// Linux native page behavior is covered separately in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
