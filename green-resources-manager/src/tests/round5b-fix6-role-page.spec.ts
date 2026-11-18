// @vitest-environment node
/**
 * Round 5B-Fix 6 — 角色 × 精确页面联合授权 + 未声明角色白名单默认关闭。
 *
 * 真实调用 trusted-webcontents（register 绑定页面策略）+ validate-sender-frame
 * （isPageAllowedForEntry / isPageAllowedForRole / isAuthorizedSender）+ ipc-gate（secureHandle）。覆盖：
 *  - pet 角色 + 精确 pet 页面 + pet-only 通道 → 允许；
 *  - pet 角色 + video 页面 → 拒绝；
 *  - video 角色 + 精确 video file 页面 + open-external 类通道 → 允许；
 *  - video 角色 + pet 页面 → 拒绝；
 *  - main 角色 + pet/video 页面 → 拒绝；
 *  - pet/video 调未声明 allowedRoles 的旧通道 → 拒绝（默认 main/folder）；
 *  - main/folder 调旧通道 → 保持兼容；
 *  - iframe、伪 sender、关闭后 sender → 拒绝；
 *  - 高风险通道（delete-file / sqlite-save / folder-delete 等）pet/video 拒绝、
 *    main/folder 保持兼容，未授权时 handler 不执行。
 * 全部使用内存状态与 stub handler，不访问真实 SaveData / database.db。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const tw = require('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const { secureHandle, isAuthorizedSender, defaultAllowedRoles } = require('../../electron/utils/ipc-gate')

function makeWc(id: number) {
  return { id, isDestroyed: () => false }
}
function makeDeadWc(id: number) {
  return { id, isDestroyed: () => true }
}

// 生产配置：main=index、folder=index+#/folder/（pet/video 页面路径在登记时绑定到窗口）
function configureProd() {
  configureSenderValidation({
    isDev: false,
    indexPath: 'C:\\app\\dist\\index.html',
    pagesRoot: 'C:\\app\\dist',
  })
}

const INDEX = 'file:///C:/app/dist/index.html'
const PET = 'file:///C:/app/dist/pet.html'
const VIDEO = 'file:///C:/app/dist/html/video-player.html'
const FOLDER_HASH = 'file:///C:/app/dist/index.html#/folder/f1?pageId=videos'

function capture(handler: (...args: any[]) => any, opts: any = {}) {
  const h = new Map<string, (...a: any[]) => any>()
  secureHandle({ handle: (c: string, fn: any) => h.set(c, fn) } as never, 'x', handler, opts)
  return h.get('x')!
}

let mainWc: any, folderWc: any, videoWc: any, petWc: any
beforeEach(() => {
  tw.clearTrustedWebContents()
  configureProd()
  mainWc = makeWc(3001)
  folderWc = makeWc(3002)
  videoWc = makeWc(3003)
  petWc = makeWc(3004)
  // Round 5B-Fix 7：pet/video 的精确页面路径在登记时绑定到窗口（页面身份与 webContents 绑定）
  tw.registerTrustedWebContents(mainWc, 'main', { type: 'main' })
  tw.registerTrustedWebContents(folderWc, 'folder', { type: 'folder' })
  tw.registerTrustedWebContents(videoWc, 'video', { type: 'video', path: 'C:\\app\\dist\\html\\video-player.html' })
  tw.registerTrustedWebContents(petWc, 'pet', { type: 'pet', path: 'C:\\app\\dist\\pet.html' })
})
afterEach(() => tw.clearTrustedWebContents())

describe('Round 5B-Fix 6 — 角色 × 精确页面联合授权', () => {
  it('pet 角色 + 精确 pet 页面 + pet-only 通道 → 允许', async () => {
    const h = capture(async () => ({ ok: true }), { allowedRoles: ['pet'] })
    const r = await h({ sender: petWc, senderFrame: { parent: null, url: PET } })
    expect(r).toEqual({ ok: true })
  })

  it('pet 角色 + video 页面 → 拒绝（handler 不执行）', async () => {
    let called = 0
    const h = capture(async () => { called++; return { ok: true } }, { allowedRoles: ['pet'] })
    const r = await h({ sender: petWc, senderFrame: { parent: null, url: VIDEO } })
    expect(r.code).toBe('UNAUTHORIZED')
    expect(called).toBe(0)
  })

  it('video 角色 + 精确 video file 页面 + open-external 类通道 → 允许', async () => {
    let called = 0
    const h = capture(async () => { called++; return { success: true } }, { allowedRoles: ['main', 'folder', 'video'] })
    const r = await h({ sender: videoWc, senderFrame: { parent: null, url: `${VIDEO}?path=...` } })
    expect(r).toEqual({ success: true })
    expect(called).toBe(1)
  })

  it('video 角色 + pet 页面 → 拒绝', async () => {
    const h = capture(async () => ({ ok: true }), { allowedRoles: ['main', 'folder', 'video'] })
    const r = await h({ sender: videoWc, senderFrame: { parent: null, url: PET } })
    expect(r.code).toBe('UNAUTHORIZED')
  })

  it('main 角色 + pet/video 页面 → 拒绝', () => {
    expect(isAuthorizedSender({ sender: mainWc, senderFrame: { parent: null, url: PET } })).toBe(false)
    expect(isAuthorizedSender({ sender: mainWc, senderFrame: { parent: null, url: VIDEO } })).toBe(false)
    expect(isAuthorizedSender({ sender: mainWc, senderFrame: { parent: null, url: INDEX } })).toBe(true)
  })

  it('main 角色 + 辅助页（pet/video）必须拒绝；仅 main 页面放行', () => {
    expect(isAuthorizedSender({ sender: mainWc, senderFrame: { parent: null, url: PET } })).toBe(false)
    expect(isAuthorizedSender({ sender: mainWc, senderFrame: { parent: null, url: VIDEO } })).toBe(false)
  })

  it('folder 角色 + 文件夹窗口路由（index+#/folder/）→ 允许；folder + pet 页面 → 拒绝', () => {
    expect(isAuthorizedSender({ sender: folderWc, senderFrame: { parent: null, url: FOLDER_HASH } })).toBe(true)
    // folder 在 index 但无 #/folder/ 路由 → 拒绝（精确路由）
    expect(isAuthorizedSender({ sender: folderWc, senderFrame: { parent: null, url: INDEX } })).toBe(false)
    expect(isAuthorizedSender({ sender: folderWc, senderFrame: { parent: null, url: PET } })).toBe(false)
  })

  it('iframe、伪 sender（同 id 异对象）、关闭后 sender → 拒绝', () => {
    const impostor = makeWc(3003) // 同 id 不同对象（伪造 video sender）
    expect(isAuthorizedSender({ sender: impostor, senderFrame: { parent: null, url: VIDEO } })).toBe(false)
    const dead = makeDeadWc(3004)
    tw.unregisterTrustedWebContents(petWc)
    expect(isAuthorizedSender({ sender: petWc, senderFrame: { parent: null, url: PET } })).toBe(false)
    expect(isAuthorizedSender({ sender: petWc, senderFrame: { parent: {}, url: PET } })).toBe(false)
    void dead
  })
})

describe('Round 5B-Fix 6 — 未声明 allowedRoles 的通道默认关闭（仅 main/folder）', () => {
  it('默认策略：未声明 allowedRoles → 仅 main/folder', () => {
    expect(defaultAllowedRoles()).toEqual(['main', 'folder'])
  })

  it('pet / video 调未声明 allowedRoles 的旧通道 → 拒绝', async () => {
    const h = capture(async () => ({ ok: true }))
    expect((await h({ sender: petWc, senderFrame: { parent: null, url: PET } })).code).toBe('UNAUTHORIZED')
    expect((await h({ sender: videoWc, senderFrame: { parent: null, url: VIDEO } })).code).toBe('UNAUTHORIZED')
  })

  it('main / folder 调未声明 allowedRoles 的旧通道 → 保持兼容（执行 handler）', async () => {
    let called = 0
    const h = capture(async () => { called++; return { ok: true } })
    expect(await h({ sender: mainWc, senderFrame: { parent: null, url: INDEX } })).toEqual({ ok: true })
    expect(await h({ sender: folderWc, senderFrame: { parent: null, url: FOLDER_HASH } })).toEqual({ ok: true })
    expect(called).toBe(2)
  })

  it('高风险通道反例：delete-file / sqlite-save / folder-delete 对 pet/video 拒绝、main/folder 兼容', async () => {
    const channels = ['delete-file', 'sqlite-save-page-resources', 'sqlite-save-settings', 'folder-delete', 'category-delete']
    for (const ch of channels) {
      let called = 0
      const handlers = new Map<string, any>()
      secureHandle({ handle: (c: string, fn: any) => handlers.set(c, fn) } as never, ch, async () => { called++; return { success: true } })
      const h = handlers.get(ch)!
      // pet / video → 拒绝，handler 不执行
      expect((await h({ sender: petWc, senderFrame: { parent: null, url: PET } })).code, ch).toBe('UNAUTHORIZED')
      expect((await h({ sender: videoWc, senderFrame: { parent: null, url: VIDEO } })).code, ch).toBe('UNAUTHORIZED')
      expect(called, `${ch} pet/video 不得执行`).toBe(0)
      // main / folder → 保持兼容
      expect((await h({ sender: mainWc, senderFrame: { parent: null, url: INDEX } })).success, ch).toBe(true)
      expect((await h({ sender: folderWc, senderFrame: { parent: null, url: FOLDER_HASH } })).success, ch).toBe(true)
      expect(called, `${ch} main/folder 应执行`).toBe(2)
    }
  })

  it('未授权响应不泄露路径 / 堆栈 / 数据库信息', async () => {
    const h = capture(async () => ({ ok: true }))
    const r = await h({ sender: petWc, senderFrame: { parent: null, url: PET } })
    expect(r.code).toBe('UNAUTHORIZED')
    expect(JSON.stringify(r)).not.toMatch(/[A-Za-z]:[\\/]/)
    expect(JSON.stringify(r)).not.toContain('stack')
    expect(JSON.stringify(r)).not.toContain('sqlite')
  })
})

describe('Round 5B-Fix 6 — 生产注册处角色×页面契约（源码）', () => {
  it('高风险 handler 文件使用 secureHandle 且不白名单 pet/video（默认 main/folder）', () => {
    const files = [
      'electron/ipc/file-handlers.js',
      'electron/ipc/resource-folder-handlers.js',
      'electron/main.js',
      'electron/ipc/settings-handlers.js',
    ]
    for (const rel of files) {
      const src = readFileSync(join(process.cwd(), rel), 'utf8')
      expect(src, rel).toContain('secureHandle(ipcMain,')
      // 这些高风险注册处不得显式允许 pet / video
      expect(src, `${rel} 不得允许 pet 角色`).not.toMatch(/allowedRoles[^)]*\bpet\b/)
      expect(src, `${rel} 不得允许 video 角色`).not.toMatch(/allowedRoles[^)]*\bvideo\b/)
    }
  })

  it('dev 模式下 video 角色从 file://video-player.html 调用 open-external 授权链通过', async () => {
    tw.clearTrustedWebContents()
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
    const devVideo = makeWc(4001)
    tw.registerTrustedWebContents(devVideo, 'video', { type: 'video', path: 'C:\\app\\public\\html\\video-player.html' })
    // 开发环境视频窗口实际加载 file://video-player.html
    const ev = { sender: devVideo, senderFrame: { parent: null, url: 'file:///C:/app/public/html/video-player.html?path=%2Fm%2Fv.mp4' } }
    expect(isAuthorizedSender(ev)).toBe(true)
    let called = 0
    const h = capture(async () => { called++; return { success: true } }, { allowedRoles: ['main', 'folder', 'video'] })
    expect((await h(ev)).success).toBe(true)
    expect(called).toBe(1)
    // 同 dev 下 pet 角色在 dev pet 页面调用该通道 → 拒绝
    const devPet = makeWc(4002)
    tw.registerTrustedWebContents(devPet, 'pet')
    const petEv = { sender: devPet, senderFrame: { parent: null, url: 'http://localhost:5173/pet.html' } }
    expect((await h(petEv)).code).toBe('UNAUTHORIZED')
  })
})

// Explicit Windows runtime for the existing drive-letter authorization fixtures.
// Linux native page behavior is covered separately in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
