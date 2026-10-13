// @vitest-environment node
/**
 * Round 5B-Fix 5 — 视频窗口 cleanup / 错误脱敏定向测试。
 *
 * 真实调用 sanitizeVideoError（纯函数）与 openVideoWindow（mock electron），覆盖：
 *  - 错误脱敏：未知异常不返回绝对路径 / 内部异常信息；
 *  - loadURL 失败 → 销毁仍存活的失败窗口 + 注销（同一原始对象引用）+ 数组清空；
 *  - closed/destroyed 重复触发 cleanup 仅一次；
 *  - cleanup 期间触发 destroyed/closed 仍只注销一次；
 *  - 失败/销毁窗口不保留在 videoWindows。
 * 全部使用内存 mock / 临时视频文件，不访问真实 SaveData / database.db。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { sanitizeVideoError } = require('../../electron/window/video-window')

describe('Round 5B-Fix 5 — sanitizeVideoError 错误脱敏', () => {
  it('含盘符绝对路径 → 稳定公开文案', () => {
    const out = sanitizeVideoError('failed to load C:\\Users\\x\\video.html')
    expect(out).toBe('视频播放器加载失败，请稍后重试')
    expect(out).not.toContain('C:')
  })
  it('含堆栈 / 文件扩展名 → 稳定公开文案', () => {
    expect(sanitizeVideoError('load failed\n  at fn (C:\\a\\b.js:1:1)')).toBe('视频播放器加载失败，请稍后重试')
    expect(sanitizeVideoError('no such file /x/movie.mp4')).toBe('视频播放器加载失败，请稍后重试')
  })
  it('受控文案（无路径/堆栈/扩展名）→ 原样返回', () => {
    expect(sanitizeVideoError('找不到 video-player.html 文件')).toBe('找不到 video-player.html 文件')
    expect(sanitizeVideoError('视频文件不存在')).toBe('视频文件不存在')
  })
})

describe('Round 5B-Fix 5 — 视频窗口生命周期 cleanup', () => {
  const origLoad = require('module')._load
  let mockBW: any
  let instances: any[]
  let controls: { loadResult: () => Promise<void>; destroyCalls: number[] }

  beforeEach(() => {
    controls = { loadResult: async () => {}, destroyCalls: [] }
    instances = []
    require('module')._load = function (request: string, parent: any, isMain: boolean) {
      if (request === 'electron') {
        mockBW = function (this: any, opts: any) {
          this.opts = opts
          this._destroyed = false
          this.id = 99130 + instances.length
          const listeners: Record<string, Function[]> = {}
          this.isDestroyed = () => this._destroyed
          this.destroy = () => {
            this._destroyed = true
            controls.destroyCalls.push(this.id)
            ;[...(listeners['destroyed'] || [])].forEach((f: Function) => f())
          }
          this.loadURL = () => controls.loadResult()
          this.webContents = {
            id: this.id,
            isDestroyed: () => this._destroyed,
            on: (e: string, f: Function) => { (listeners[e] ??= []).push(f) },
            setWindowOpenHandler: () => {},
            getURL: () => 'file:///C:/app/public/html/video-player.html',
          }
          this.on = (e: string, f: Function) => { (listeners[e] ??= []).push(f) }
          this.emit = (e: string) => { ;[...(listeners[e] || [])].forEach((f: Function) => f()) }
          this._listeners = listeners
          instances.push(this)
        }
        return { app: { getAppPath: () => process.cwd() }, BrowserWindow: mockBW }
      }
      return origLoad(request, parent, isMain)
    }
    // 清除缓存使 openVideoWindow 重新 require('electron') 命中 mock
    delete require.cache[require.resolve('../../electron/window/video-window')]
    delete require.cache[require.resolve('../../electron/utils/validate-sender-frame')]
  })
  afterEach(() => { require('module')._load = origLoad; instances = [] })

  function makeVideo() {
    const tmp = mkdtempSync(join(tmpdir(), 'r5bfix5-video-'))
    const v = join(tmp, 'movie.mp4')
    writeFileSync(v, 'video-bytes')
    return { tmp, v }
  }

  it('loadURL 失败 → 销毁仍存活失败窗口 + 注销（原始对象）+ 数组清空 + 错误脱敏', async () => {
    const { tmp, v } = makeVideo()
    try {
      controls.loadResult = async () => { throw new Error('Failed to load C:\\app\\public\\html\\video-player.html') }
      const { openVideoWindow, getAllVideoWindows } = require('../../electron/window/video-window')
      const r = await openVideoWindow(v, {}, true)
      expect(r.success).toBe(false)
      expect(r.error).toBe('视频播放器加载失败，请稍后重试') // 脱敏，不泄露绝对路径
      expect(JSON.stringify(r)).not.toContain('C:')
      expect(JSON.stringify(r)).not.toContain('video-player.html')
      expect(getAllVideoWindows().length).toBe(0)
      // 失败窗口已销毁
      expect(instances[0]._destroyed).toBe(true)
      expect(controls.destroyCalls).toHaveLength(1)
      // 可信身份已注销（原始对象引用）
      const tw = require('../../electron/utils/trusted-webcontents')
      expect(tw.getTrustedRole(instances[0].webContents)).toBeNull()
      tw.clearTrustedWebContents()
    } finally { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 忽略 */ } }
  })

  it('closed + destroyed 重复触发 cleanup 仅一次（注销/销毁单次）', async () => {
    const { tmp, v } = makeVideo()
    try {
      controls.loadResult = async () => {}
      const { openVideoWindow, getAllVideoWindows } = require('../../electron/window/video-window')
      await openVideoWindow(v, {}, true)
      const inst = instances[0]
      inst.emit('closed')
      inst.emit('destroyed')
      inst.emit('closed')
      expect(getAllVideoWindows().length).toBe(0)
      expect(controls.destroyCalls.length).toBeLessThanOrEqual(1)
      const tw = require('../../electron/utils/trusted-webcontents')
      expect(tw.getTrustedWebContentsIds()).not.toContain(inst.webContents.id)
      tw.clearTrustedWebContents()
    } finally { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 忽略 */ } }
  })

  it('cleanup 期间触发 destroyed（destroy → destroyed 事件）仍只注销一次', async () => {
    const { tmp, v } = makeVideo()
    try {
      controls.loadResult = async () => { throw new Error('fail') }
      const { openVideoWindow, getAllVideoWindows } = require('../../electron/window/video-window')
      await openVideoWindow(v, {}, true)
      const inst = instances[0]
      // loadURL 失败 → cleanup → destroy → 'destroyed' → cleanup 再次触发 → 幂等
      expect(inst._destroyed).toBe(true)
      expect(getAllVideoWindows().length).toBe(0)
      const tw = require('../../electron/utils/trusted-webcontents')
      expect(tw.getTrustedWebContentsIds()).not.toContain(inst.webContents.id)
      tw.clearTrustedWebContents()
    } finally { try { rmSync(tmp, { recursive: true, force: true }) } catch { /* 忽略 */ } }
  })
})
