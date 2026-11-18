// @vitest-environment node
/**
 * Round 21A：Electron path.txt 解析定向测试。
 *
 * 覆盖：LF / CRLF / 无尾部换行 / 空内容 / 目标文件不存在 / 路径含空格。
 * 直接调用真实解析函数 scripts/lib/electron-resolve.cjs（不是字符串搜索伪测试）。
 */
import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { resolveElectronExecutable } from '../../scripts/lib/electron-resolve.cjs'

let _tmp: string | null = null
function makeRoot(dirName: string): string {
  // 根目录本身带空格，覆盖「路径包含空格」场景
  const base = join(tmpdir(), 'grm path test')
  mkdirSync(base, { recursive: true })
  _tmp = mkdtempSync(join(base, dirName))
  return _tmp
}

afterEach(() => {
  if (_tmp) {
    try { rmSync(_tmp, { recursive: true, force: true }) } catch (_) { /* 清理失败不掩盖结果 */ }
    _tmp = null
  }
})

function setupElectronDir(root: string, exeName: string, withExe = true) {
  const elDir = join(root, 'node_modules', 'electron')
  mkdirSync(join(elDir, 'dist'), { recursive: true })
  if (withExe) {
    writeFileSync(join(elDir, 'dist', exeName), 'binary-placeholder')
  }
}

describe('electron-resolve: path.txt 规范化', () => {
  it('path.txt 包含 LF 尾部换行时正确解析', () => {
    const root = makeRoot('lf-')
    setupElectronDir(root, 'electron.exe')
    writeFileSync(join(root, 'node_modules', 'electron', 'path.txt'), 'electron.exe\n')
    const res = resolveElectronExecutable(root)
    expect(res.source).toBe('path-txt')
    expect(res.path.endsWith('electron.exe')).toBe(true)
    expect(existsSync(res.path)).toBe(true)
  })

  it('path.txt 包含 CRLF 尾部换行时正确解析', () => {
    const root = makeRoot('crlf-')
    setupElectronDir(root, 'electron.exe')
    writeFileSync(join(root, 'node_modules', 'electron', 'path.txt'), 'electron.exe\r\n')
    const res = resolveElectronExecutable(root)
    expect(res.path.endsWith('electron.exe')).toBe(true)
  })

  it('path.txt 无尾部换行时正确解析', () => {
    const root = makeRoot('nonewline-')
    setupElectronDir(root, 'electron.exe')
    writeFileSync(join(root, 'node_modules', 'electron', 'path.txt'), 'electron.exe')
    const res = resolveElectronExecutable(root)
    expect(res.path.endsWith('electron.exe')).toBe(true)
  })

  it('path.txt 内容为空时抛错并提示重装', () => {
    const root = makeRoot('empty-')
    setupElectronDir(root, 'electron.exe')
    writeFileSync(join(root, 'node_modules', 'electron', 'path.txt'), '\r\n')
    expect(() => resolveElectronExecutable(root)).toThrow(/内容为空|path\.txt/)
  })

  it('path.txt 指向不存在的文件时抛错', () => {
    const root = makeRoot('missingexe-')
    setupElectronDir(root, 'electron.exe', false)
    writeFileSync(join(root, 'node_modules', 'electron', 'path.txt'), 'electron-missing.exe\n')
    expect(() => resolveElectronExecutable(root)).toThrow(/不存在/)
  })

  it('path.txt 缺失（未安装 electron）时抛错', () => {
    const root = makeRoot('nofile-')
    mkdirSync(join(root, 'node_modules'), { recursive: true })
    expect(() => resolveElectronExecutable(root)).toThrow(/path\.txt|npm install/)
  })

  it('路径包含空格时解析出的可执行文件路径可用', () => {
    const root = makeRoot('space dir-')
    setupElectronDir(root, 'electron.exe')
    writeFileSync(join(root, 'node_modules', 'electron', 'path.txt'), 'electron.exe')
    const res = resolveElectronExecutable(root)
    expect(res.path).toContain(' ')
    expect(existsSync(res.path)).toBe(true)
  })
})
