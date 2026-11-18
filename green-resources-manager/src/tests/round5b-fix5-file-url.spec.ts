// @vitest-environment node
/**
 * Round 5B-Fix 5 — 严格 file URL 解析定向测试。
 *
 * 真实调用 normalizeFileUrlToWindowsPath / sameWindowsPath / isAllowedVideoNavigation /
 * isAllowedPetNavigation（全部经严格解析器），覆盖任务要求的每种拒绝形式。
 * 只使用纯函数与字符串，不访问真实 SaveData / database.db。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { normalizeFileUrlToWindowsPath, sameWindowsPath } = require('../../electron/utils/validate-sender-frame')
const { isAllowedVideoNavigation } = require('../../electron/window/video-window')
const { isAllowedPetNavigation } = require('../../electron/window/pet-window')

const PET_PAGE = 'C:\\app\\dist\\pet.html'
const VIDEO_PAGE = 'C:\\app\\public\\html\\video-player.html'

describe('Round 5B-Fix 5 — 严格 file URL 解析（normalizeFileUrlToWindowsPath）', () => {
  it('正常 file URL + query → 允许（query 仅在路径验证后忽略）', () => {
    expect(normalizeFileUrlToWindowsPath('file:///C:/app/dist/pet.html?x=1&y=%20')).toBe('c:\\app\\dist\\pet.html')
  })
  it('大小写差异 → 允许（Windows 大小写不敏感）', () => {
    expect(normalizeFileUrlToWindowsPath('file:///C:/APP/DIST/PET.HTML')).toBe('c:\\app\\dist\\pet.html')
  })
  it('literal ../ 绕回真实页面 → 拒绝', () => {
    expect(normalizeFileUrlToWindowsPath('file:///C:/app/dist/../dist/pet.html')).toBeNull()
  })
  it('%2e%2e 绕回真实页面 → 拒绝', () => {
    expect(normalizeFileUrlToWindowsPath('file:///C:/app/dist/%2e%2e/dist/pet.html')).toBeNull()
    expect(normalizeFileUrlToWindowsPath('file:///C:/app/dist/%2e./dist/pet.html')).toBeNull()
    expect(normalizeFileUrlToWindowsPath('file:///C:/app/dist/.%2e/dist/pet.html')).toBeNull()
  })
  it('编码反斜杠/斜杠（%5c/%2f）改变路径层级 → 拒绝', () => {
    expect(normalizeFileUrlToWindowsPath('file:///C:/app%5c..%5c..%5cpet.html')).toBeNull()
    expect(normalizeFileUrlToWindowsPath('file:///C:/app/dist%2f..%2f..%2fpet.html')).toBeNull()
    expect(normalizeFileUrlToWindowsPath('file:///C:/app%2Fdist%2Fpet.html')).toBeNull()
  })
  it('file://server/...（非空 hostname）→ 拒绝', () => {
    expect(normalizeFileUrlToWindowsPath('file://server/C:/app/dist/pet.html')).toBeNull()
  })
  it('file://localhost/... → 明确拒绝', () => {
    expect(normalizeFileUrlToWindowsPath('file://localhost/C:/app/dist/pet.html')).toBeNull()
  })
  it('data / javascript / http / https → 拒绝', () => {
    expect(normalizeFileUrlToWindowsPath('data:text/html,<script>1</script>')).toBeNull()
    expect(normalizeFileUrlToWindowsPath('javascript:alert(1)')).toBeNull()
    expect(normalizeFileUrlToWindowsPath('http://localhost:5173/pet.html')).toBeNull()
    expect(normalizeFileUrlToWindowsPath('https://example.com/pet.html')).toBeNull()
  })
  it('NUL（%00）→ 拒绝', () => {
    expect(normalizeFileUrlToWindowsPath('file:///C:/app/pet%00.html')).toBeNull()
  })
  it('双重编码（%252e → %2e）→ 拒绝', () => {
    expect(normalizeFileUrlToWindowsPath('file:///C:/app/dist/%252e%252e/pet.html')).toBeNull()
  })
  it('非法 percent encoding → 拒绝', () => {
    expect(normalizeFileUrlToWindowsPath('file:///C:/app/%zz.html')).toBeNull()
    expect(normalizeFileUrlToWindowsPath('file:///C:/app/%.html')).toBeNull()
  })
  it('UNC / 设备路径 / 相对路径 / 无分隔盘符 → 拒绝', () => {
    expect(normalizeFileUrlToWindowsPath('file:////server/share/pet.html')).toBeNull()
    expect(normalizeFileUrlToWindowsPath('file:///\\?/C:/app/pet.html')).toBeNull()
    expect(normalizeFileUrlToWindowsPath('file:///app/dist/pet.html')).toBeNull()
    expect(normalizeFileUrlToWindowsPath('file:///C:pet.html')).toBeNull()
  })
  it('query/hash 存在但路径安全 → 允许（hash 路由场景）', () => {
    expect(normalizeFileUrlToWindowsPath('file:///C:/app/dist/pet.html#/menu')).toBe('c:\\app\\dist\\pet.html')
  })
})

describe('Round 5B-Fix 5 — sameWindowsPath 精确比较', () => {
  it('精确相等（含 query）→ true', () => {
    expect(sameWindowsPath('file:///C:/app/dist/pet.html?x=1', PET_PAGE)).toBe(true)
  })
  it('大小写不敏感 → true', () => {
    expect(sameWindowsPath('file:///C:/APP/DIST/PET.HTML', PET_PAGE)).toBe(true)
  })
  it('literal ../ 即使规范化后等于真实页面 → false', () => {
    expect(sameWindowsPath('file:///C:/app/dist/../dist/pet.html', PET_PAGE)).toBe(false)
  })
  it('%2e%2e 即使规范化后等于真实页面 → false', () => {
    expect(sameWindowsPath('file:///C:/app/dist/%2e%2e/dist/pet.html', PET_PAGE)).toBe(false)
  })
  it('file://localhost/... → false', () => {
    expect(sameWindowsPath('file://localhost/C:/app/dist/pet.html', PET_PAGE)).toBe(false)
  })
})

describe('Round 5B-Fix 5 — 视频 / 宠物导航授权复用严格解析器', () => {
  it('视频：正常 URL + query → 允许', () => {
    expect(isAllowedVideoNavigation('file:///C:/app/public/html/video-player.html?path=%2Fm%2Fv.mp4', VIDEO_PAGE)).toBe(true)
  })
  it('视频：%2e%2e / %5c / host 形式 → 拒绝', () => {
    expect(isAllowedVideoNavigation('file:///C:/app/public/html/%2e%2e/video-player.html', VIDEO_PAGE)).toBe(false)
    expect(isAllowedVideoNavigation('file:///C:/app%5c..%5c..%5cpublic%5chtml%5cvideo-player.html', VIDEO_PAGE)).toBe(false)
    expect(isAllowedVideoNavigation('file://server/C:/app/public/html/video-player.html', VIDEO_PAGE)).toBe(false)
  })
  it('宠物：prod 精确 pet.html → 允许；localhost/file://host → 拒绝', () => {
    expect(isAllowedPetNavigation('file:///C:/app/dist/pet.html', false, PET_PAGE)).toBe(true)
    expect(isAllowedPetNavigation('file://localhost/C:/app/dist/pet.html', false, PET_PAGE)).toBe(false)
    expect(isAllowedPetNavigation('file:///C:/app/dist/%2e%2e/dist/pet.html', false, PET_PAGE)).toBe(false)
  })
})

// Explicit Windows runtime for the existing drive-letter authorization fixtures.
// Linux native page behavior is covered separately in linux-local-pages.spec.ts.
const pagePlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')!
beforeEach(() => Object.defineProperty(process, 'platform', { ...pagePlatformDescriptor, value: 'win32' }))
afterEach(() => Object.defineProperty(process, 'platform', pagePlatformDescriptor))
