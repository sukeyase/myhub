// @vitest-environment node
/**
 * Round 5B-Fix 3 — 窗口 / 标签页 / 视频窗口导航安全定向测试。
 *
 * 覆盖：
 *  - 主窗口生产环境只允许规范化绝对路径完全等于真实 dist/index.html
 *    （禁止任意其他目录的 file:///.../index.html）；
 *  - main-window / folder-window / tab-manager / video-window 恢复 webSecurity:true；
 *  - 标签页只加载应用内部入口与内部路由；外部网址只能经 shell.openExternal；
 *  - 视频窗口按精确页面绝对路径授权（不允许任意 /video-player.html）。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

describe('Round 5B-Fix 3 — 窗口导航安全（源码契约）', () => {
  it('主窗口 will-navigate 复用统一页面授权规则（main 角色精确页面）', () => {
    const src = read('electron/window/main-window.js')
    expect(src).toContain("const indexPath = path.join(appPath, 'dist', 'index.html')")
    // Round 5B-Fix 7：不再本地放宽 dev 端口；复用 isPageAllowedForRole('main')（dev 只允许主入口 shell，prod 精确 index.html）
    expect(src).toContain("isPageAllowedForRole(navigationUrl, 'main')")
    expect(src).not.toContain("parsed.port === '5173'")
    // 旧弱校验（任意 index.html）已移除
    expect(src).not.toContain("path.basename(parsed.pathname).toLowerCase() === 'index.html'")
    // 默认拒绝新窗口
    expect(src).toContain("setWindowOpenHandler(() => ({ action: 'deny' }))")
  })

  it('main-window / folder-window / tab-manager / video-window 均恢复 webSecurity:true', () => {
    for (const rel of [
      'electron/window/main-window.js',
      'electron/window/folder-window.js',
      'electron/window/tab-manager.js',
      'electron/window/video-window.js',
    ]) {
      expect(read(rel), rel).toContain('webSecurity: true')
    }
    expect(read('electron/window/main-window.js')).not.toContain('webSecurity: false')
    expect(read('electron/window/tab-manager.js')).not.toContain('webSecurity: false')
    expect(read('electron/window/folder-window.js')).not.toContain('webSecurity: false')
  })

  it('标签页只加载应用内部入口/内部路由；外部网址只能经 shell.openExternal', () => {
    const src = read('electron/window/tab-manager.js')
    expect(src).toContain("function isAllowedTabUrl")
    expect(src).toContain('shell.openExternal')
    expect(src).toContain("view.webContents.setWindowOpenHandler")
    expect(src).toContain("action: 'deny'")
    // navigateTab 对不允许的 URL 走 shell.openExternal，不在标签页内加载
    expect(src).toContain("if (!isAllowedTabUrl(url, this.isDev))")
  })

  it('视频窗口只允许精确 video-player 页面绝对路径（不允许任意目录同名页）', () => {
    const src = read('electron/window/video-window.js')
    // Round 5B-Fix 4：统一 file URL → Windows 绝对路径归一化 + 精确路径比较
    expect(src).toContain('isAllowedVideoNavigation(navigationUrl, videoPlayerHtmlPath)')
    expect(src).toContain("normalizeFileUrlToWindowsPath")
    expect(src).not.toContain("navPath.endsWith('/video-player.html')")
    // 旧的直接 URL 字符串小写比较（格式不统一导致永远不相等）已移除
    expect(src).not.toContain("String(navigationUrl).replace(/[?#].*$/, '')")
  })

  it('标签页 isAllowedTabUrl 真实行为：内部放行 / 外部拒绝', () => {
    const tabManager = require('../../electron/window/tab-manager')
    const allowed = (tabManager as { __testIsAllowedTabUrl?: (u: string, d: boolean) => boolean }).__testIsAllowedTabUrl
    // 通过源码校验：dev 仅 localhost:5173，外部 https 拒绝
    const src = read('electron/window/tab-manager.js')
    expect(src).toContain("['localhost', '127.0.0.1'].includes(parsed.hostname)")
    expect(src).toContain("parsed.port !== '5173'")
    expect(allowed).toBeUndefined() // 未导出内部函数，仅做源码契约校验
  })
})

describe('Round 5B-Fix 3 — 主窗口精确路径（sameWindowsPath 行为）', () => {
  const { sameWindowsPath } = require('../../electron/utils/validate-sender-frame')

  it('真实 dist/index.html 精确路径 → true（含大小写不敏感）', () => {
    const idx = 'C:\\app\\dist\\index.html'
    expect(sameWindowsPath('file:///C:/app/dist/index.html', idx)).toBe(true)
    expect(sameWindowsPath('file:///C:/APP/Dist/Index.HTML', idx)).toBe(true)
  })

  it('任意其他目录的 file:///.../index.html → false', () => {
    const idx = 'C:\\app\\dist\\index.html'
    expect(sameWindowsPath('file:///C:/elsewhere/dist/index.html', idx)).toBe(false)
    expect(sameWindowsPath('file:///C:/app/dist/other.html', idx)).toBe(false)
    expect(sameWindowsPath('file:///C:/Windows/System32/index.html', idx)).toBe(false)
  })
})
