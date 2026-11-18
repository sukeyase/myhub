// @vitest-environment node
/**
 * Round 5B-Fix 7 — 开发环境角色 × 精确页面授权矩阵。
 *
 * 真实调用 trusted-webcontents（register 绑定页面策略）+ validate-sender-frame
 * （isPageAllowedForEntry / isAuthorizedSender）。覆盖 Codex 实际复现的漏洞：
 *   main/folder 在开发模式不得通过任意 localhost:5173 路径（/pet.html、
 *   /arbitrary.html、/@fs/...、/@id/...、/src/...、/node_modules/...）。
 *
 * 矩阵：
 *   main + / → 允许；main + /pet.html、/arbitrary.html、/@fs、/@id、/src、/node_modules → 拒绝
 *   folder + /#/folder/f1?pageId=videos → 允许；folder + /、/pet.html、/#/settings → 拒绝
 *   pet + /pet.html → 允许；pet + / → 拒绝
 *   video + 精确本地 video-player.html 带 query → 允许；video + 其他 → 拒绝
 *   同 id 伪 sender、iframe、销毁后 sender → 拒绝
 * 全部使用内存状态，不访问真实 SaveData / database.db。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const tw = require('../../electron/utils/trusted-webcontents')
const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
const { isAuthorizedSender } = require('../../electron/utils/ipc-gate')

function makeWc(id: number) { return { id, isDestroyed: () => false } }

const VIDEO_PATH = 'C:\\app\\public\\html\\video-player.html'

let mainWc: any, folderWc: any, petWc: any, videoWc: any
beforeEach(() => {
  tw.clearTrustedWebContents()
  configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  mainWc = makeWc(5001)
  folderWc = makeWc(5002)
  petWc = makeWc(5003)
  videoWc = makeWc(5004)
  tw.registerTrustedWebContents(mainWc, 'main', { type: 'main' })
  tw.registerTrustedWebContents(folderWc, 'folder', { type: 'folder' })
  tw.registerTrustedWebContents(petWc, 'pet', { type: 'pet', path: null })
  tw.registerTrustedWebContents(videoWc, 'video', { type: 'video', path: VIDEO_PATH })
})
afterEach(() => tw.clearTrustedWebContents())

function auth(wc: any, url: string) {
  return isAuthorizedSender({ sender: wc, senderFrame: { parent: null, url } })
}

const V = 'http://localhost:5173'
const V127 = 'http://127.0.0.1:5173'

describe('Round 5B-Fix 7 — 开发模式 main 精确主入口', () => {
  it('main + / 与 /index.html → 允许', () => {
    expect(auth(mainWc, `${V}/`)).toBe(true)
    expect(auth(mainWc, `${V}/index.html`)).toBe(true)
    expect(auth(mainWc, `${V127}/`)).toBe(true)
  })
  it('main + /pet.html → 拒绝', () => {
    expect(auth(mainWc, `${V}/pet.html`)).toBe(false)
  })
  it('main + /arbitrary.html → 拒绝', () => {
    expect(auth(mainWc, `${V}/arbitrary.html`)).toBe(false)
  })
  it('main + /@fs/... → 拒绝', () => {
    expect(auth(mainWc, `${V}/@fs/C:/Windows/win.ini`)).toBe(false)
  })
  it('main + /@id/... /src/... /node_modules/... → 拒绝', () => {
    expect(auth(mainWc, `${V}/@id/vue`)).toBe(false)
    expect(auth(mainWc, `${V}/src/main.ts`)).toBe(false)
    expect(auth(mainWc, `${V}/node_modules/vue/dist/vue.js`)).toBe(false)
  })
  it('main + 非 5173 端口 / 外域 / https → 拒绝', () => {
    expect(auth(mainWc, 'http://localhost:8080/')).toBe(false)
    expect(auth(mainWc, 'http://evil.com/')).toBe(false)
    expect(auth(mainWc, 'https://example.com/')).toBe(false)
  })
})

describe('Round 5B-Fix 7 — 开发模式 folder 精确文件夹路由', () => {
  it('folder + /#/folder/f1?pageId=videos → 允许', () => {
    expect(auth(folderWc, `${V}/#/folder/f1?pageId=videos`)).toBe(true)
  })
  it('folder + / → 拒绝（无 #/folder/ 路由）', () => {
    expect(auth(folderWc, `${V}/`)).toBe(false)
  })
  it('folder + /pet.html → 拒绝', () => {
    expect(auth(folderWc, `${V}/pet.html`)).toBe(false)
  })
  it('folder + /#/settings → 拒绝（非 folder 路由）', () => {
    expect(auth(folderWc, `${V}/#/settings`)).toBe(false)
  })
  it('folder + /#/folder/ 之外任意 hash / 内部路径 → 拒绝', () => {
    expect(auth(folderWc, `${V}/#/home`)).toBe(false)
    expect(auth(folderWc, `${V}/@fs/C:/Windows/win.ini`)).toBe(false)
  })
})

describe('Round 5B-Fix 7 — 开发模式 pet / video', () => {
  it('pet + /pet.html → 允许；pet + / → 拒绝', () => {
    expect(auth(petWc, `${V}/pet.html`)).toBe(true)
    expect(auth(petWc, `${V}/`)).toBe(false)
    expect(auth(petWc, `${V}/index.html`)).toBe(false)
  })
  it('video + 精确本地 video-player.html 带 query → 允许；其他 → 拒绝', () => {
    expect(auth(videoWc, 'file:///C:/app/public/html/video-player.html?path=%2Fm%2Fv.mp4&title=x')).toBe(true)
    expect(auth(videoWc, 'file:///C:/app/public/html/video-player.html')).toBe(true)
    expect(auth(videoWc, 'file:///C:/app/public/html/other.html')).toBe(false)
    expect(auth(videoWc, `${V}/video-player.html`)).toBe(false)
  })
})

describe('Round 5B-Fix 7 — 同 id 伪 sender / iframe / 销毁后 sender', () => {
  it('同 id 不同对象（伪造 video sender）→ 拒绝', () => {
    const impostor = makeWc(5004)
    expect(auth(impostor, 'file:///C:/app/public/html/video-player.html')).toBe(false)
  })
  it('iframe（senderFrame.parent 非 null）→ 拒绝', () => {
    expect(isAuthorizedSender({ sender: mainWc, senderFrame: { parent: {}, url: `${V}/` } })).toBe(false)
  })
  it('销毁（注销）后 sender → 拒绝', () => {
    tw.unregisterTrustedWebContents(petWc)
    expect(auth(petWc, `${V}/pet.html`)).toBe(false)
  })
})

// Explicit Windows runtime for the existing drive-letter authorization fixtures.
// Linux native page behavior is covered separately in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
