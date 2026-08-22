/**
 * storage-path-validation 共享 helper 测试（Phase 17 基础层）
 *
 * 验证 validateRelativePath(relativePath, pathApi) 行为与抽取前
 * storage-binding-service 原有逻辑完全一致：
 *  - 空字符串合法
 *  - 非字符串拒绝
 *  - 绝对路径拒绝
 *  - ../ / ..\ 开头拒绝
 *  - 盘符路径拒绝
 *  - UNC 拒绝
 *  - 正常相对路径允许
 */
import { describe, it, expect } from 'vitest'
import path from 'path'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { validateRelativePath } =
  require('../../electron/utils/storage-path-validation')

describe('validateRelativePath', () => {
  // ===== 空字符串 =====
  it('P-01: 空字符串合法（卷根目录）', () => {
    expect(validateRelativePath('', path.win32)).toBe(true)
  })

  // ===== 非字符串 =====
  it('P-02: null → false', () => {
    expect(validateRelativePath(null as unknown as string)).toBe(false)
  })

  it('P-03: undefined → false', () => {
    expect(validateRelativePath(undefined as unknown as string)).toBe(false)
  })

  it('P-04: 数字 → false', () => {
    expect(validateRelativePath(123 as unknown as string)).toBe(false)
  })

  it('P-05: 对象 → false', () => {
    expect(validateRelativePath({} as unknown as string)).toBe(false)
  })

  // ===== 绝对路径 =====
  it('P-06: Windows 绝对路径 → false', () => {
    expect(validateRelativePath('C:\\Windows\\System32', path.win32)).toBe(false)
  })

  it('P-07: / 根路径 → false', () => {
    expect(validateRelativePath('/usr/bin', path.posix)).toBe(false)
  })

  // ===== 遍历 =====
  it('P-08: .. → false', () => {
    expect(validateRelativePath('..', path.win32)).toBe(false)
  })

  it('P-09: ../ → false', () => {
    expect(validateRelativePath('../etc/passwd', path.win32)).toBe(false)
  })

  it('P-10: ..\\ → false', () => {
    expect(validateRelativePath('..\\..\\system', path.win32)).toBe(false)
  })

  // ===== 盘符 =====
  it('P-11: 盘符绝对路径 → false', () => {
    expect(validateRelativePath('C:\\Windows', path.win32)).toBe(false)
    expect(validateRelativePath('D:\\Data', path.win32)).toBe(false)
    expect(validateRelativePath('e:\\files', path.win32)).toBe(false)
  })

  // ===== UNC =====
  it('P-12: UNC 反斜杠 → false', () => {
    expect(validateRelativePath('\\\\server\\share', path.win32)).toBe(false)
  })

  it('P-13: UNC 正斜杠 → false', () => {
    expect(validateRelativePath('//server/share', path.win32)).toBe(false)
  })

  // ===== 正常相对路径 =====
  it('P-14: 普通文件名', () => {
    expect(validateRelativePath('file.txt', path.win32)).toBe(true)
  })

  it('P-15: 嵌套目录', () => {
    expect(validateRelativePath('Music\\album\\track.mp3', path.win32)).toBe(true)
  })

  it('P-16: 带空格', () => {
    expect(validateRelativePath('My Games\\save.dat', path.win32)).toBe(true)
  })

  it('P-17: 中文路径', () => {
    expect(validateRelativePath('游戏存档\\进度.sav', path.win32)).toBe(true)
  })

  // ===== 默认 pathApi（无参数）=====
  it('P-18: 默认使用 path.win32', () => {
    expect(validateRelativePath('Music\\file.mp3')).toBe(true)
    expect(validateRelativePath('..')).toBe(false)
    expect(validateRelativePath('')).toBe(true)
  })
})
