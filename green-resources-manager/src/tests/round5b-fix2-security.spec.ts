/**
 * Round 5B-Fix 2 — Electron 安全整改定向测试
 *
 * 覆盖：
 * 1. 统一 IPC sender 门（ipc-gate）：真实登记 webContents + 顶层帧 + 应用入口 URL 才放行；
 *    伪造 sender / 子 frame / 销毁窗口 / 恶意 URL 一律拒绝。
 * 2. secureHandle 未授权返回稳定公开错误码 { ok:false, code:'UNAUTHORIZED' }，不泄露路径/堆栈。
 * 3. 破坏性路径守卫：拒绝盘符根 / UNC / 系统目录 / 主目录根 / 应用根 / SaveData 根 /
 *    数据库文件 / symlink·junction 越界；放行受信根内合法删除。
 * 4. file-utils deleteFile / deleteDirectory 经守卫：合法临时缓存删除成功，危险目标拒绝。
 * 5. 主窗口导航边界（will-navigate + setWindowOpenHandler）源码契约。
 * 6. 视频窗口：最小 preload 存在且只暴露 openExternal；无 allowRunningInsecureContent；
 *    webSecurity:true。
 * 7. open-external 协议白名单（拒绝 file/data/javascript/vbscript 等）。
 *
 * 全部只使用 :memory: / 独立临时目录，不访问真实 SaveData / database.db。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join, parse, sep } from 'node:path'

// ===========================================================================
// 1. 统一 IPC sender 门
// ===========================================================================
describe('Round 5B-Fix 2 — IPC sender 门', () => {
  const trustedWebContents = require('../../electron/utils/trusted-webcontents')
  const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
  const { isAuthorizedSender, secureHandle, denied } = require('../../electron/utils/ipc-gate')

  // Only this IPC block uses Windows page paths; filesystem blocks stay native.
  const pagePlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
  beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatform, value: 'win32' }))
  afterEach(() => Object.defineProperty(process, 'platform', pagePlatform))

  const wc = { id: 70001 }

  beforeEach(() => {
    trustedWebContents.clearTrustedWebContents()
    configureSenderValidation({ isDev: true, indexPath: null, pagesRoot: null })
  })

  afterEach(() => {
    trustedWebContents.clearTrustedWebContents()
  })

  const topFrame = (url: string) => ({ parent: null, url })
  const childFrame = (url: string) => ({ parent: {}, url })

  it('合法主窗口顶层帧可调用（登记对象 === sender，dev 应用入口）', () => {
    trustedWebContents.registerTrustedWebContents(wc as never, 'main')
    expect(isAuthorizedSender({ sender: wc, senderFrame: topFrame('http://localhost:5173/') })).toBe(true)
    expect(isAuthorizedSender({ sender: wc, senderFrame: topFrame('http://127.0.0.1:5173/') })).toBe(true)
  })

  it('伪造 sender（同 id 不同对象）拒绝', () => {
    trustedWebContents.registerTrustedWebContents(wc as never, 'main')
    expect(isAuthorizedSender({ sender: { id: 70001 }, senderFrame: topFrame('http://localhost:5173/') })).toBe(false)
  })

  it('未登记（销毁窗口）立即失去权限', () => {
    trustedWebContents.registerTrustedWebContents(wc as never, 'main')
    trustedWebContents.clearTrustedWebContents() // 模拟窗口销毁 unregister
    expect(isAuthorizedSender({ sender: wc, senderFrame: topFrame('http://localhost:5173/') })).toBe(false)
  })

  it('子 frame / 恶意 URL / 空 sender 拒绝', () => {
    trustedWebContents.registerTrustedWebContents(wc as never, 'main')
    expect(isAuthorizedSender({ sender: wc, senderFrame: childFrame('http://localhost:5173/') })).toBe(false)
    expect(isAuthorizedSender({ sender: wc, senderFrame: topFrame('https://evil.example.com/') })).toBe(false)
    expect(isAuthorizedSender({ sender: wc, senderFrame: topFrame('file:///C:/etc/passwd') })).toBe(false)
    expect(isAuthorizedSender({ sender: wc, senderFrame: null })).toBe(false)
    expect(isAuthorizedSender(null)).toBe(false)
    expect(isAuthorizedSender({ sender: null, senderFrame: topFrame('http://localhost:5173/') })).toBe(false)
  })

  it('prod 角色×精确页面联合授权：main 只允许 index.html；video/pet 只允许各自页面', () => {
    const { configureSenderValidation } = require('../../electron/utils/validate-sender-frame')
    configureSenderValidation({ isDev: false, indexPath: 'C:\\app\\dist\\index.html', pagesRoot: 'C:\\app\\dist' })
    const mainWc = { id: 70003, isDestroyed: () => false }
    const videoWc = { id: 70004, isDestroyed: () => false }
    const petWc = { id: 70005, isDestroyed: () => false }
    trustedWebContents.clearTrustedWebContents()
    // Round 5B-Fix 7：pet/video 精确页面路径在登记时绑定到窗口
    trustedWebContents.registerTrustedWebContents(mainWc as never, 'main', { type: 'main' })
    trustedWebContents.registerTrustedWebContents(videoWc as never, 'video', { type: 'video', path: 'C:\\app\\dist\\html\\video-player.html' })
    trustedWebContents.registerTrustedWebContents(petWc as never, 'pet', { type: 'pet', path: 'C:\\app\\dist\\pet.html' })
    // main 只允许真实 index.html；main 配辅助页面 → 拒绝
    expect(isAuthorizedSender({ sender: mainWc, senderFrame: topFrame('file:///C:/app/dist/index.html') })).toBe(true)
    expect(isAuthorizedSender({ sender: mainWc, senderFrame: topFrame('file:///C:/app/dist/html/video-player.html') })).toBe(false)
    expect(isAuthorizedSender({ sender: mainWc, senderFrame: topFrame('file:///C:/app/dist/pet.html') })).toBe(false)
    // video 只允许精确 video-player.html；配 pet 页面 / index → 拒绝
    expect(isAuthorizedSender({ sender: videoWc, senderFrame: topFrame('file:///C:/app/dist/html/video-player.html') })).toBe(true)
    expect(isAuthorizedSender({ sender: videoWc, senderFrame: topFrame('file:///C:/app/dist/pet.html') })).toBe(false)
    expect(isAuthorizedSender({ sender: videoWc, senderFrame: topFrame('file:///C:/app/dist/index.html') })).toBe(false)
    // pet 只允许精确 pet.html；配 video 页面 / index → 拒绝
    expect(isAuthorizedSender({ sender: petWc, senderFrame: topFrame('file:///C:/app/dist/pet.html') })).toBe(true)
    expect(isAuthorizedSender({ sender: petWc, senderFrame: topFrame('file:///C:/app/dist/html/video-player.html') })).toBe(false)
    expect(isAuthorizedSender({ sender: petWc, senderFrame: topFrame('file:///C:/app/dist/index.html') })).toBe(false)
    // 任意角色的任意系统/外域页面 → 拒绝
    expect(isAuthorizedSender({ sender: mainWc, senderFrame: topFrame('file:///C:/Windows/System32/notepad.html') })).toBe(false)
    expect(isAuthorizedSender({ sender: mainWc, senderFrame: topFrame('https://evil.example.com/') })).toBe(false)
  })

  it('secureHandle：未授权返回稳定公开错误码，授权正常执行；handler 异常不泄露', async () => {
    const registered = new Map<string, (...args: unknown[]) => unknown>()
    const mockIpc = { handle: (ch: string, h: (...args: unknown[]) => unknown) => { registered.set(ch, h) } }
    secureHandle(mockIpc as never, 'sensitive-op', async () => ({ ok: true, data: 'secret' }))
    secureHandle(mockIpc as never, 'throwing-op', async () => { throw new Error('C:\\secret\\stack-trace') })
    const h = registered.get('sensitive-op')!
    const t = registered.get('throwing-op')!

    trustedWebContents.registerTrustedWebContents(wc as never, 'main')
    const okEvent = { sender: wc, senderFrame: topFrame('http://localhost:5173/') }
    expect(await h(okEvent)).toEqual({ ok: true, data: 'secret' })

    // 未授权（Round 5B-Fix 3：deny 信封新增稳定 message，不泄露路径/堆栈）
    const deniedResult = await h({ sender: { id: 999 }, senderFrame: topFrame('http://localhost:5173/') })
    expect(deniedResult).toEqual({ ok: false, code: 'UNAUTHORIZED', channel: 'sensitive-op', message: '未授权的调用来源' })
    expect(JSON.stringify(deniedResult)).not.toContain('C:')
    expect(JSON.stringify(deniedResult)).not.toContain('stack')

    // handler 抛错 → 只返回稳定公开错误码（未知异常脱敏；含路径的 message 不泄露）
    const errResult = await t(okEvent)
    expect(errResult).toEqual({ ok: false, code: 'IPC_ERROR', message: '操作失败，请稍后重试' })
    expect(JSON.stringify(errResult)).not.toContain('C:')
    expect(JSON.stringify(errResult)).not.toContain('secret')
    expect(denied('x').code).toBe('UNAUTHORIZED')
  })
})

// ===========================================================================
// 2. 破坏性路径守卫
// ===========================================================================
describe('Round 5B-Fix 2 — 破坏性路径守卫', () => {
  const guard = require('../../electron/utils/destructive-path-guard')

  let base = ''
  let saveData = ''
  let appRoot = ''
  let tempRoot = ''
  let cfg: ReturnType<typeof guard.buildGuardConfig>

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'r5bfix2-guard-'))
    saveData = join(base, 'SaveData')
    appRoot = join(base, 'app')
    tempRoot = join(base, 'GreenResourcesManager')
    mkdirSync(join(saveData, 'CustomPages'), { recursive: true })
    mkdirSync(join(saveData, 'covers'), { recursive: true })
    mkdirSync(appRoot, { recursive: true })
    mkdirSync(tempRoot, { recursive: true })
    cfg = guard.buildGuardConfig({ dataDirectory: saveData, appRoot, tempDir: tempRoot })
  })

  afterEach(() => {
    try { rmSync(base, { recursive: true, force: true }) } catch { /* 忽略 */ }
  })

  it('合法受信根内删除（缓存/封面/缩略图/CustomPages）放行', () => {
    const cacheFile = join(tempRoot, 'cache.bin')
    const cover = join(saveData, 'covers', 'g1_x.jpg')
    const customDir = join(saveData, 'CustomPages', 'my-page')
    expect(guard.assertSafeDeletePath(cacheFile, cfg, { kind: 'file' }).ok).toBe(true)
    expect(guard.assertSafeDeletePath(cover, cfg, { kind: 'file' }).ok).toBe(true)
    expect(guard.assertSafeDeletePath(customDir, cfg, { kind: 'directory' }).ok).toBe(true)
  })

  it('拒绝盘符根 / UNC / 设备路径 / ADS / 空字节', () => {
    const driveRoot = parse(process.cwd()).root
    expect(guard.assertSafeDeletePath(driveRoot, cfg, { kind: 'directory' }).code).toBe('PATH_FORBIDDEN')
    expect(guard.assertSafeDeletePath('\\\\server\\share\\x', cfg, { kind: 'file' }).code).toBe('PATH_FORBIDDEN')
    expect(guard.assertSafeDeletePath('file.txt:ads', cfg, { kind: 'file' }).code).toBe('PATH_FORBIDDEN')
    expect(guard.assertSafeDeletePath('bad\u0000name', cfg, { kind: 'file' }).code).toBe('PATH_FORBIDDEN')
    expect(guard.assertSafeDeletePath('', cfg, { kind: 'file' }).ok).toBe(false)
  })

  it('拒绝系统目录 / 主目录根 / 应用根 / SaveData 根 / 数据库文件', () => {
    const sysRoot = parse(process.cwd()).root
    expect(guard.assertSafeDeletePath(join(sysRoot, 'Windows'), cfg, { kind: 'directory' }).ok).toBe(false)
    expect(guard.assertSafeDeletePath(join(sysRoot, 'Program Files'), cfg, { kind: 'directory' }).ok).toBe(false)
    expect(guard.assertSafeDeletePath(appRoot, cfg, { kind: 'directory' }).ok).toBe(false)
    expect(guard.assertSafeDeletePath(saveData, cfg, { kind: 'directory' }).ok).toBe(false)
    expect(guard.assertSafeDeletePath(join(saveData, 'database.db'), cfg, { kind: 'file' }).ok).toBe(false)
    expect(guard.assertSafeDeletePath(join(saveData, 'settings.json'), cfg, { kind: 'file' }).ok).toBe(false)
  })

  it('拒绝 symlink / junction 越界到受信根之外', () => {
    const outside = mkdtempSync(join(tmpdir(), 'r5bfix2-outside-'))
    try {
      const link = join(saveData, 'CustomPages', 'escape')
      const type = process.platform === 'win32' ? 'junction' as const : 'dir' as const
      try {
        symlinkSync(outside, link, type)
      } catch {
        // 平台不支持创建符号链接 → 该断言无法执行，跳过
        return
      }
      const r = guard.assertSafeDeletePath(link, cfg, { kind: 'directory' })
      expect(r.ok).toBe(false)
      expect(r.code).toBe('PATH_FORBIDDEN')
    } finally {
      try { rmSync(outside, { recursive: true, force: true }) } catch { /* 忽略 */ }
    }
  })
})

// ===========================================================================
// 3. file-utils 删除经守卫（合法临时缓存删除成功 / 危险目标拒绝）
// ===========================================================================
describe('Round 5B-Fix 2 — deleteFile / deleteDirectory 守卫接线', () => {
  const fileUtils = require('../../electron/utils/file-utils')
  const guard = require('../../electron/utils/destructive-path-guard')

  let base = ''
  let saveData = ''
  let tempRoot = ''

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'r5bfix2-file-'))
    saveData = join(base, 'SaveData')
    tempRoot = join(base, 'GreenResourcesManager')
    mkdirSync(join(saveData, 'CustomPages'), { recursive: true })
    mkdirSync(tempRoot, { recursive: true })
    fileUtils.setDeleteGuardConfig(guard.buildGuardConfig({
      dataDirectory: saveData,
      appRoot: join(base, 'app'),
      tempDir: tempRoot,
    }))
  })

  afterEach(() => {
    try { rmSync(base, { recursive: true, force: true }) } catch { /* 忽略 */ }
  })

  it('合法临时缓存/缩略图删除成功', async () => {
    const cacheFile = join(tempRoot, 'thumb.png')
    writeFileSync(cacheFile, 'x')
    const r1 = await fileUtils.deleteFile(cacheFile)
    expect(r1.success).toBe(true)
    expect(existsSync(cacheFile)).toBe(false)

    const cacheDir = join(saveData, 'CustomPages', 'page-1')
    mkdirSync(cacheDir, { recursive: true })
    writeFileSync(join(cacheDir, 'data.json'), '{}')
    const r2 = await fileUtils.deleteDirectory(cacheDir)
    expect(r2.success).toBe(true)
    expect(existsSync(cacheDir)).toBe(false)
  })

  it('危险目标（盘符根 / SaveData 根 / 数据库 / 系统目录）删除被拒，稳定错误码', async () => {
    const driveRoot = parse(process.cwd()).root
    expect((await fileUtils.deleteDirectory(driveRoot)).code).toBe('PATH_FORBIDDEN')
    expect((await fileUtils.deleteDirectory(saveData)).code).toBe('PATH_FORBIDDEN')
    expect((await fileUtils.deleteFile(join(saveData, 'database.db'))).code).toBe('PATH_FORBIDDEN')
    expect((await fileUtils.deleteDirectory('\\\\server\\share')).code).toBe('PATH_FORBIDDEN')
    expect((await fileUtils.deleteFile('C:\\Windows\\system32\\evil.dll')).code).toBe('PATH_FORBIDDEN')
    // 拒绝响应不泄露绝对路径/堆栈
    const denied = await fileUtils.deleteFile(join(saveData, 'database.db'))
    expect(JSON.stringify(denied)).not.toContain(saveData)
    expect(JSON.stringify(denied)).not.toContain('stack')
  })
})

// ===========================================================================
// 4. 主窗口导航边界 + 视频窗口 + open-external 协议白名单（源码契约）
// ===========================================================================
describe('Round 5B-Fix 2 — 主窗口 / 视频窗口 / open-external 安全契约', () => {
  const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8')

  it('主窗口注册 will-navigate 且复用统一 main 页面授权，拒绝新窗口', () => {
    const src = read('electron/window/main-window.js')
    expect(src).toContain("mainWindow.webContents.on('will-navigate'")
    expect(src).toContain("mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))")
    // Round 5B-Fix 7：不复用端口级宽松校验；统一走 isPageAllowedForRole('main')
    expect(src).toContain("isPageAllowedForRole(navigationUrl, 'main')")
    expect(src).not.toContain("parsed.port === '5173'")
    expect(src).toContain("const indexPath = path.join(appPath, 'dist', 'index.html')")
  })

  it('视频窗口只暴露固定媒体能力及关闭事件', () => {
    const preloadPath = resolve(process.cwd(), 'electron/preload/video-preload.js')
    expect(existsSync(preloadPath)).toBe(true)
    const preload = readFileSync(preloadPath, 'utf8')
    expect(preload).toContain('contextBridge.exposeInMainWorld')
    expect(preload).toContain("openExternal: (filePath) => ipcRenderer.invoke('open-external', filePath)")
    expect(preload).not.toMatch(/require\(['"]fs['"]\)/)
    expect(preload).not.toMatch(/require\(['"]better-sqlite3['"]\)/)
    expect(Array.from(preload.matchAll(/^  (\w+): /gm), match => match[1])).toEqual([
      'openExternal', 'readPlayback', 'beginPlayback', 'updatePlayback', 'closePlayback',
      'onVideoPlaybackCloseRequested',
      'listVideoBookmarks', 'addVideoBookmark', 'updateVideoBookmark', 'deleteVideoBookmark', 'saveVideoFrame',
      'listVideoEpisodes', 'switchVideoEpisode',
      'loadVideoSubtitles', 'pickVideoSubtitles', 'videoPlaybackCloseReady',
    ])
    expect(Array.from(preload.matchAll(/ipcRenderer\.(\w+)\(/g), match => match[1])
      .filter(method => method !== 'invoke')).toEqual(['on', 'removeListener'])
    expect(Array.from(preload.matchAll(/ipcRenderer\.invoke\('([^']+)'/g), match => match[1])).toEqual([
      'open-external', 'playback:read', 'playback:begin', 'playback:update', 'playback:close',
      'video:bookmarks:list', 'video:bookmarks:add', 'video:bookmarks:update', 'video:bookmarks:delete', 'video:save-frame',
      'video:list-episodes', 'video:switch-episode', 'video:load-subtitles', 'video:pick-subtitles', 'playback:video-close-ready',
    ])
    expect(preload).toContain("ipcRenderer.on('playback:prepare-video-close', listener)")
    expect(preload).toContain("ipcRenderer.removeListener('playback:prepare-video-close', listener)")
    expect(preload).toContain("contextBridge.exposeInMainWorld('electronAPI', Object.freeze(api))")
  })

  it('视频窗口 webSecurity:true、无 allowRunningInsecureContent:true、使用最小 preload、限制导航', () => {
    const src = read('electron/window/video-window.js')
    expect(src).toContain('webSecurity: true')
    expect(src).not.toMatch(/allowRunningInsecureContent:\s*true/)
    expect(src).toContain("'preload', 'video-preload.js')") // 最小 preload 路径
    expect(src).toContain("videoWindow.webContents.on('will-navigate'")
    expect(src).toContain("videoWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))")
    // 不再指向不存在的项目根 preload.js
    expect(src).not.toContain("path.join(__dirname, '../../preload.js')")
  })

  it('open-external uses the shared HTTP(S) policy and retains a distinct local-file branch', () => {
    const src = read('electron/ipc/system-handlers.js')
    expect(src).toContain("require('../utils/external-url-policy')")
    expect(src).toContain('if (isAllowedExternalHttpUrl(input))')
    expect(src).toContain("return { success: false, error: '不支持的协议' }")
    // 非盘符的 scheme 仍在系统处理程序的独立本地文件路径之外被拒绝。
    expect(src).toContain('schemeMatch')
    expect(src).toContain("!/^[a-zA-Z]:[\\\\/]/.test(input)")
  })

  it('统一 IPC 门已接入敏感 handler 文件（delete/write/open-external/sqlite/存储绑定）', () => {
    for (const rel of [
      'electron/ipc/file-handlers.js',
      'electron/ipc/system-handlers.js',
      'electron/ipc/storage-binding-handlers.js',
      'electron/services/game-process.js',
      'electron/main.js',
    ]) {
      const src = read(rel)
      expect(src, `${rel} 应使用 secureHandle`).toContain('secureHandle(ipcMain, ')
      expect(src, `${rel} 应引入 ipc-gate`).toContain('ipc-gate')
    }
  })
})
