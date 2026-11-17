// @vitest-environment node
/**
 * Round 5B-Fix 5 — 窗口角色授权定向测试。
 *
 * 真实调用 trusted-webcontents（register/unregister/getTrustedRole）、ipc-gate
 * （secureHandle allowedRoles / isAuthorizedSender）。覆盖：
 *  - register 强制明确角色（缺失 / 未知角色拒绝）；
 *  - unregister 必须使用登记时原始对象引用（同 id 不同对象拒绝；重复注销仅一次）；
 *  - secureHandle allowedRoles 在执行 handler 前校验角色；
 *  - main 调 pet-only 通道拒绝；pet 调 main-only 通道拒绝；
 *  - pet 顶层精确 pet.html 允许；iframe（子帧）拒绝；
 *  - 关闭注销后立即拒绝。
 * 未授权响应不泄露路径/堆栈/数据库信息。
 * 只使用内存状态与纯 mock，不访问真实 SaveData。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const tw = require('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const { secureHandle, isAuthorizedSender, denied } = require('../../electron/utils/ipc-gate')

function capture(handler: (...args: any[]) => any, opts: any = {}) {
  const h = new Map<string, (...a: any[]) => any>()
  secureHandle({ handle: (c: string, fn: any) => h.set(c, fn) } as never, 'x', handler, opts)
  return h.get('x')!
}

const DEV_MAIN_URL = 'http://localhost:5173/'
const DEV_PET_URL = 'http://localhost:5173/pet.html'

function makeWc(id: number) {
  return { id, isDestroyed: () => false }
}

describe('Round 5B-Fix 5 — trusted registry 角色', () => {
  beforeEach(() => {
    tw.clearTrustedWebContents()
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  })
  afterEach(() => tw.clearTrustedWebContents())

  it('register 缺失角色 / 未知角色 → 拒绝；合法角色 → 接受', () => {
    const wc = makeWc(1001)
    expect(tw.registerTrustedWebContents(wc as never)).toBe(false) // 缺失
    expect(tw.registerTrustedWebContents(wc as never, 'admin' as never)).toBe(false) // 未知
    expect(tw.registerTrustedWebContents(wc as never, 'pet')).toBe(true)
    expect(tw.getTrustedRole(wc)).toBe('pet')
  })

  it('同 id 不同对象 → 拒绝（身份严格 ===）', () => {
    const wc = makeWc(1002)
    tw.registerTrustedWebContents(wc as never, 'main')
    const impostor = makeWc(1002)
    expect(tw.getTrustedRole(impostor)).toBeNull()
    expect(isAuthorizedSender({ sender: impostor, senderFrame: { parent: null, url: DEV_MAIN_URL } })).toBe(false)
  })

  it('unregister 使用登记时原始对象 → 成功；同 id 临时对象 {id} / 异对象 → 拒绝且不删除', () => {
    const wc = makeWc(1003)
    tw.registerTrustedWebContents(wc as never, 'main')
    // 传 { id } 临时对象：身份不匹配 → 拒绝，登记保留
    expect(tw.unregisterTrustedWebContents({ id: 1003 } as never)).toBe(false)
    expect(tw.getTrustedRole(wc)).toBe('main')
    // 同 id 不同对象：拒绝
    expect(tw.unregisterTrustedWebContents(makeWc(1003) as never)).toBe(false)
    expect(tw.getTrustedRole(wc)).toBe('main')
    // 原始对象引用 → 成功
    expect(tw.unregisterTrustedWebContents(wc as never)).toBe(true)
    expect(tw.getTrustedRole(wc)).toBeNull()
  })

  it('重复注销仅一次（第二次返回 false，身份已移除）', () => {
    const wc = makeWc(1004)
    tw.registerTrustedWebContents(wc as never, 'video')
    expect(tw.unregisterTrustedWebContents(wc as never)).toBe(true)
    expect(tw.unregisterTrustedWebContents(wc as never)).toBe(false)
    expect(tw.getTrustedWebContentsIds()).not.toContain(1004)
  })

  it('正确对象错误角色 → secureHandle 拒绝（角色不符）', async () => {
    const mainWc = makeWc(1005)
    tw.registerTrustedWebContents(mainWc as never, 'main')
    const h = capture(async () => ({ ok: true, data: 'pet-secret' }), { allowedRoles: ['pet'] })
    const r = await h({ sender: mainWc, senderFrame: { parent: null, url: DEV_MAIN_URL } })
    expect(r.code).toBe('UNAUTHORIZED')
    expect(JSON.stringify(r)).not.toContain('pet-secret')
    expect(JSON.stringify(r)).not.toContain('C:')
  })
})

describe('Round 5B-Fix 5 — secureHandle allowedRoles 通道白名单', () => {
  const mainWc = makeWc(2001)
  const petWc = makeWc(2002)
  const mainEvent = () => ({ sender: mainWc, senderFrame: { parent: null, url: DEV_MAIN_URL } })
  const petEvent = () => ({ sender: petWc, senderFrame: { parent: null, url: DEV_PET_URL } })

  beforeEach(() => {
    tw.clearTrustedWebContents()
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
    tw.registerTrustedWebContents(mainWc as never, 'main')
    tw.registerTrustedWebContents(petWc as never, 'pet')
  })
  afterEach(() => tw.clearTrustedWebContents())

  it('main 调 pet-only 通道 → 拒绝；pet 调 pet-only 通道 → 放行', async () => {
    const h = capture(async () => ({ ok: true }), { allowedRoles: ['pet'] })
    expect((await h(petEvent())).ok).toBe(true)
    const denied = await h(mainEvent())
    expect(denied.code).toBe('UNAUTHORIZED')
  })

  it('pet 调 main-only 通道 → 拒绝；main 调 main-only 通道 → 放行', async () => {
    const h = capture(async () => ({ ok: true }), { allowedRoles: ['main'] })
    expect((await h(mainEvent())).ok).toBe(true)
    const denied = await h(petEvent())
    expect(denied.code).toBe('UNAUTHORIZED')
  })

  it('pet 顶层精确 pet.html → 允许（生产 prod 模式，且要求精确 pet 页面）', () => {
    configureSenderValidation({ isDev: false, indexPath: 'C:\\app\\dist\\index.html', pagesRoot: 'C:\\app\\dist' })
    // Round 5B-Fix 7：pet 精确页面路径在登记时绑定到窗口
    tw.registerTrustedWebContents(petWc as never, 'pet', { type: 'pet', path: 'C:\\app\\dist\\pet.html' })
    expect(isAuthorizedSender({ sender: petWc, senderFrame: { parent: null, url: 'file:///C:/app/dist/pet.html' } })).toBe(true)
    // pet 角色配 video 页面 / index 页面 → 拒绝（角色×页面联合授权）
    expect(isAuthorizedSender({ sender: petWc, senderFrame: { parent: null, url: 'file:///C:/app/dist/html/video-player.html' } })).toBe(false)
    expect(isAuthorizedSender({ sender: petWc, senderFrame: { parent: null, url: 'file:///C:/app/dist/index.html' } })).toBe(false)
  })

  it('iframe（senderFrame.parent 非 null）→ 拒绝，即使已登记且角色匹配', () => {
    const petIframe = { sender: petWc, senderFrame: { parent: {}, url: DEV_PET_URL } }
    expect(isAuthorizedSender(petIframe)).toBe(false)
  })

  it('关闭注销后 → 立即拒绝', async () => {
    const h = capture(async () => ({ ok: true }), { allowedRoles: ['pet'] })
    expect((await h(petEvent())).ok).toBe(true)
    tw.unregisterTrustedWebContents(petWc as never)
    const r = await h(petEvent())
    expect(r.code).toBe('UNAUTHORIZED')
    expect(JSON.stringify(r)).not.toContain('C:')
    expect(JSON.stringify(r)).not.toContain('stack')
  })

  it('未授权响应稳定信封：不泄露路径 / 堆栈 / 数据库信息', () => {
    const d = denied('sensitive', '未授权的调用来源')
    expect(d.code).toBe('UNAUTHORIZED')
    expect(JSON.stringify(d)).not.toMatch(/[A-Za-z]:[\\/]/)
    expect(JSON.stringify(d)).not.toContain('stack')
    expect(JSON.stringify(d)).not.toContain('sqlite')
  })
})

describe('Round 5B-Fix 5 — 视频 / 宠物生产注册处角色契约', () => {
  it('video-window 以 \'video\' 登记（绑定精确页面）、open-video-window 仅 main/folder', () => {
    const vw = require('node:fs').readFileSync(require('node:path').join(process.cwd(), 'electron/window/video-window.js'), 'utf8')
    expect(vw).toContain("registerTrustedWebContents(trustedContents, 'video', { type: 'video', path: videoPlayerHtmlPath })")
    expect(vw).toContain("allowedRoles: ['main', 'folder']")
  })
  it('pet-window 以 \'pet\' 登记（绑定精确页面）、宠物通道逐条白名单（含 main 入口）', () => {
    const pw = require('node:fs').readFileSync(require('node:path').join(process.cwd(), 'electron/window/pet-window.js'), 'utf8')
    expect(pw).toContain("registerTrustedWebContents(trustedContents, 'pet', { type: 'pet', path: petHtmlPath })")
    expect(pw).toContain("const PET_MAIN_ROLES = ['pet', 'main']")
    expect(pw).toContain("const PET_ONLY_ROLES = ['pet']")
    const scoped = [...pw.matchAll(/secureHandle\(ipcMain, '([^']+)'[\s\S]*?\{ allowedRoles: (PET_(?:MAIN|ONLY)_ROLES) \}\)/g)]
    expect(scoped.filter(([, , role]) => role === 'PET_MAIN_ROLES').map(([, channel]) => channel)).toEqual([
      'show-pet-window', 'hide-pet-window', 'toggle-pet-window', 'is-pet-window-visible',
    ])
    expect(scoped.filter(([, , role]) => role === 'PET_ONLY_ROLES').map(([, channel]) => channel)).toEqual([
      'get-pet-window-position', 'move-pet-window', 'resize-pet-window',
      'set-pet-window-zoom', 'get-pet-window-zoom', 'adjust-pet-window-zoom',
    ])
    expect(scoped).toHaveLength((pw.match(/secureHandle\(ipcMain,/g) || []).length)
  })
  it('open-external（视频 preload 唯一通道）允许 main/folder/video', () => {
    const sh = require('node:fs').readFileSync(require('node:path').join(process.cwd(), 'electron/ipc/system-handlers.js'), 'utf8')
    expect(sh).toContain("allowedRoles: ['main', 'folder', 'video']")
  })
})

// Explicit Windows runtime for the existing drive-letter authorization fixtures.
// Linux native page behavior is covered separately in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
