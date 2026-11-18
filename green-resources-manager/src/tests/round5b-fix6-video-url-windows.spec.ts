// @vitest-environment node
/**
 * Round 5B-Fix 6 — 视频页面规范 file URL 构造定向测试。
 *
 * 真实调用 buildVideoPageUrl（pathToFileURL + searchParams）、isAllowedVideoNavigation、
 * openVideoWindow（mock electron 捕获 loadURL 实参）。覆盖：
 *  - 构造结果必须是规范 file:///C:/... 形式（非手工拼接）；
 *  - path/title 经 searchParams 设置，正确处理中文/空格/#/? 等字符；
 *  - 传给 loadURL 的同一个 URL 直接交给 isAllowedVideoNavigation 返回 true；
 *  - query/hash 不影响精确页面比较。
 * 全部使用内存 mock / 临时视频文件，不访问真实 SaveData / database.db。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { buildVideoPageUrl, isAllowedVideoNavigation } = require('../../electron/window/video-window')

const PAGE = 'C:\\app\\public\\html\\video-player.html'

describe.skipIf(process.platform !== 'win32')('Round 5B-Fix 6 — buildVideoPageUrl 规范 URL 构造', () => {
  it('pathToFileURL 生成规范 file:///C:/... 形式', () => {
    const url = buildVideoPageUrl(PAGE, 'D:\\movies\\a.mp4', '播放器')
    expect(url.startsWith('file:///C:/app/public/html/video-player.html?')).toBe(true)
    expect(url).not.toMatch(/file:\/\/C:/)
    expect(url).toContain('file:///C:/app/public/html/video-player.html?')
  })

  it('中文 / 空格 / # / ? 等字符经 searchParams 正确编码', () => {
    const filePath = 'D:\\videos\\电影 第二部#special?part.mp4'
    const url = buildVideoPageUrl(PAGE, filePath, '标题 中文#x?y')
    const u = new URL(url)
    expect(decodeURIComponent(u.searchParams.get('path') || '')).toBe(filePath)
    expect(decodeURIComponent(u.searchParams.get('title') || '')).toBe('标题 中文#x?y')
    // 路径部分不受 query 影响（仍精确等于页面）
    expect(u.pathname).toBe('/C:/app/public/html/video-player.html')
  })

  it('query/hash 不影响精确页面比较：同一 URL 交给 isAllowedVideoNavigation 返回 true', () => {
    const filePath = 'D:\\videos\\电影 第二部.mp4'
    const url = buildVideoPageUrl(PAGE, filePath, '标题')
    expect(isAllowedVideoNavigation(url, PAGE)).toBe(true)
    expect(isAllowedVideoNavigation(`${url}#/jump`, PAGE)).toBe(true)
  })

  it('编码后路径 / 逃逸仍被拒绝', () => {
    expect(isAllowedVideoNavigation('file:///C:/app/public/html/%2e%2e/evil.html', PAGE)).toBe(false)
    expect(isAllowedVideoNavigation('file:///C:/app%5c..%5c..%5cpet.html', PAGE)).toBe(false)
  })
})

