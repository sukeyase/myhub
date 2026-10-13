// @vitest-environment node
/**
 * Round 21A / 第23阶段｜Electron原生模块ABI探针临时目录清理修复
 *
 * 直接调用真实 probeElectronAbi()（scripts/ensure-electron-native.cjs），通过最小可选依赖注入：
 *   - fs 接口（writeFileSync / mkdtempSync / rmSync）
 *   - tmpdir / root（探针脚本与调用专属 userData 目录的所在根）
 *   - resolveElectronExecutable（可抛错的解析函数）
 *   - run（可返回 ABI_PROBE_OK / ABI_PROBE_FAIL / 抛错的子进程运行函数）
 *
 * 覆盖成功、失败、异常、单项清理失败与两次连续调用，全部经过真实文件系统 / 依赖注入。
 * 不启动真实 Electron、不访问真实 SaveData、不修改真实数据库。
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import * as fs from 'fs'
import { fileURLToPath } from 'url'
import { tmpdir } from 'os'
import { join } from 'path'
import { probeElectronAbi } from '../../scripts/ensure-electron-native.cjs'

const SCRIPT_PATH = fileURLToPath(new URL('../../scripts/ensure-electron-native.cjs', import.meta.url))
const SCRIPT_SRC = fs.readFileSync(SCRIPT_PATH, 'utf8')

type FsRmOptions = Parameters<typeof fs.rmSync>[1]

interface FsApi {
  writeFileSync: (path: string, data: string) => void
  mkdtempSync: (prefix: string) => string
  rmSync: (path: string, options?: FsRmOptions) => void
}

interface Capture {
  cmd?: string
  args?: string[]
  env?: Record<string, string | undefined>
  userData?: string
}

interface DepsOptions {
  root: string
  tmpRoot: string
  resolve?: { path: string } | Error
  run?: { stdout?: string; status?: number } | Error
  failRm?: (path: string) => boolean
  capture?: Capture
}

function buildDeps(opts: DepsOptions) {
  const fsApi: FsApi = {
    writeFileSync: (p, data) => fs.writeFileSync(p, data),
    mkdtempSync: (prefix) => fs.mkdtempSync(prefix),
    rmSync: (p, options) => {
      if (opts.failRm && opts.failRm(p)) {
        throw new Error('simulated rmSync failure: ' + p)
      }
      return fs.rmSync(p, options)
    },
  }
  const resolveFn = () => {
    if (opts.resolve instanceof Error) throw opts.resolve
    return opts.resolve ?? { path: 'fake-electron.exe' }
  }
  const runFn = (cmd: string, args: string[], options?: { env?: Record<string, string | undefined> }) => {
    if (opts.capture) {
      opts.capture.cmd = cmd
      opts.capture.args = args
      opts.capture.env = options?.env
      const ud = args.find((a) => a.startsWith('--user-data-dir='))
      if (ud) opts.capture.userData = ud.slice('--user-data-dir='.length)
    }
    if (opts.run instanceof Error) throw opts.run
    return opts.run ?? { stdout: 'ABI_PROBE_OK', status: 0 }
  }
  return {
    fs: fsApi,
    tmpdir: () => opts.tmpRoot,
    root: opts.root,
    resolveElectronExecutable: resolveFn,
    run: runFn,
  }
}

let baseRoot: string | null = null

beforeEach(() => {
  baseRoot = fs.mkdtempSync(join(tmpdir(), 'grm-abi-cleanup-'))
})

afterEach(() => {
  if (baseRoot) {
    try { fs.rmSync(baseRoot, { recursive: true, force: true }) } catch (_) { /* 清理失败不掩盖结果 */ }
    baseRoot = null
  }
})

function mkCur(prefix: string): { root: string; tmpRoot: string } {
  const root = join(baseRoot as string, prefix + '-root')
  const tmpRoot = join(baseRoot as string, prefix + '-tmp')
  fs.mkdirSync(root, { recursive: true })
  fs.mkdirSync(tmpRoot, { recursive: true })
  return { root, tmpRoot }
}

const probePathAt = (root: string) => join(root, '.grm-abi-probe-' + process.pid + '.js')

/** tmpRoot 下是否存在 grm-abi-probe-* 目录（应始终为 0） */
function probeDirCount(tmpRoot: string): number {
  return fs.readdirSync(tmpRoot).filter((n) => n.startsWith('grm-abi-probe-')).length
}

describe('ensure-electron-native: probeElectronAbi 临时目录清理', () => {
  it('ABI_PROBE_OK：返回 true，探针脚本与本调用 userData 均被删除', () => {
    const { root, tmpRoot } = mkCur('ok')
    const capture: Capture = {}
    const deps = buildDeps({ root, tmpRoot, run: { stdout: 'ABI_PROBE_OK', status: 0 }, capture })
    const probePath = probePathAt(root)

    expect(probeElectronAbi(deps)).toBe(true)
    expect(fs.existsSync(probePath)).toBe(false)
    expect(capture.userData).toBeTruthy()
    expect(fs.existsSync(capture.userData as string)).toBe(false)
    // ELECTRON_RUN_AS_NODE 仍被清除
    expect(capture.env?.ELECTRON_RUN_AS_NODE).toBeUndefined()
    // 本调用 userData 采用 mkdtempSync 唯一目录，位于 tmpRoot 之下
    expect((capture.userData as string).startsWith(tmpRoot)).toBe(true)
    expect(probeDirCount(tmpRoot)).toBe(0)
  })

  it('stdout 为 ABI_PROBE_FAIL：返回 false，两类临时产物均被删除', () => {
    const { root, tmpRoot } = mkCur('fail')
    const capture: Capture = {}
    const deps = buildDeps({ root, tmpRoot, run: { stdout: 'ABI_PROBE_FAIL', status: 1 }, capture })
    const probePath = probePathAt(root)

    expect(probeElectronAbi(deps)).toBe(false)
    expect(fs.existsSync(probePath)).toBe(false)
    expect(capture.userData).toBeTruthy()
    expect(fs.existsSync(capture.userData as string)).toBe(false)
    expect(probeDirCount(tmpRoot)).toBe(0)
  })

  it('resolveElectronExecutable 抛错：返回 false 并保留提示，删除探针，不删任何无关目录', () => {
    const { root, tmpRoot } = mkCur('resolve')
    const sentinel = join(tmpRoot, 'unrelated-keep-me')
    fs.mkdirSync(sentinel, { recursive: true })
    const capture: Capture = {}
    const deps = buildDeps({ root, tmpRoot, resolve: new Error('electron not found'), capture })
    const probePath = probePathAt(root)

    const spy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    let result: boolean | undefined
    let writes: string[] = []
    try {
      result = probeElectronAbi(deps)
      // 在 mockRestore 之前读回调用记录（mockRestore 会清空 mock.calls）
      writes = spy.mock.calls.map((c) => String(c[0]))
    } finally {
      spy.mockRestore()
    }
    expect(result).toBe(false)
    // 保留现有提示行为：写 ABI_PROBE_FAIL
    expect(writes.some((s) => s.includes('ABI_PROBE_FAIL'))).toBe(true)

    expect(fs.existsSync(probePath)).toBe(false)
    // 未创建、未删除任何不属于本调用的目录
    expect(capture.userData).toBeUndefined()
    expect(fs.existsSync(sentinel)).toBe(true)
    expect(fs.readdirSync(tmpRoot)).toContain('unrelated-keep-me')
  })

  it('run/spawn 抛错：原异常语义保持，探针脚本与已创建 userData 均被删除', () => {
    const { root, tmpRoot } = mkCur('spawn')
    const capture: Capture = {}
    const deps = buildDeps({ root, tmpRoot, run: new Error('spawn ENOENT'), capture })
    const probePath = probePathAt(root)

    expect(() => probeElectronAbi(deps)).toThrow('spawn ENOENT')
    expect(fs.existsSync(probePath)).toBe(false)
    expect(capture.userData).toBeTruthy()
    expect(fs.existsSync(capture.userData as string)).toBe(false)
    expect(probeDirCount(tmpRoot)).toBe(0)
  })

  it('probePath 删除失败：仍尝试删除 userData', () => {
    const { root, tmpRoot } = mkCur('probe-fail')
    const capture: Capture = {}
    const probePath = probePathAt(root)
    const deps = buildDeps({
      root,
      tmpRoot,
      run: { stdout: 'ABI_PROBE_OK', status: 0 },
      capture,
      failRm: (p) => p === probePath,
    })

    expect(probeElectronAbi(deps)).toBe(true)
    // probePath 删除失败 → 探针文件保留
    expect(fs.existsSync(probePath)).toBe(true)
    // userData 仍被删除
    expect(capture.userData).toBeTruthy()
    expect(fs.existsSync(capture.userData as string)).toBe(false)
    expect(probeDirCount(tmpRoot)).toBe(0)
  })

  it('userData 删除失败：不改变已经得到的 ABI 结果', () => {
    const { root, tmpRoot } = mkCur('ud-fail')
    const capture: Capture = {}
    const deps = buildDeps({
      root,
      tmpRoot,
      run: { stdout: 'ABI_PROBE_OK', status: 0 },
      capture,
      failRm: (p) => p === capture.userData,
    })

    expect(probeElectronAbi(deps)).toBe(true)
    // userData 删除失败 → 目录保留，但 ABI 结果不变
    expect(capture.userData).toBeTruthy()
    expect(fs.existsSync(capture.userData as string)).toBe(true)
    // 探针脚本仍被删除（userData 删除失败不阻止 probePath 清理）
    expect(fs.existsSync(probePathAt(root))).toBe(false)
  })

  it('两次连续调用：临时目录互不冲突，每次只清理自己创建的目录', () => {
    const { root, tmpRoot } = mkCur('twice')
    const c1: Capture = {}
    const c2: Capture = {}
    const d1 = buildDeps({ root, tmpRoot, run: { stdout: 'ABI_PROBE_OK', status: 0 }, capture: c1 })
    const d2 = buildDeps({ root, tmpRoot, run: { stdout: 'ABI_PROBE_OK', status: 0 }, capture: c2 })

    expect(probeElectronAbi(d1)).toBe(true)
    expect(c1.userData).toBeTruthy()
    expect(probeElectronAbi(d2)).toBe(true)
    expect(c2.userData).toBeTruthy()

    // mkdtempSync 保证两个调用专属目录互不相同
    expect(c1.userData).not.toBe(c2.userData)
    // 各自只清理自己创建的目录
    expect(fs.existsSync(c1.userData as string)).toBe(false)
    expect(fs.existsSync(c2.userData as string)).toBe(false)
    // 探针脚本在每次调用后都被清理
    expect(fs.existsSync(probePathAt(root))).toBe(false)
    expect(probeDirCount(tmpRoot)).toBe(0)
  })

  it('源码安全门禁：只删除 mkdtempSync 精确目录，无 Temp 根/通配符/批量扫描删除', () => {
    // 使用 mkdtempSync 创建本调用专属目录
    expect(SCRIPT_SRC).toMatch(/mkdtempSync\s*\(/)
    // 递归+force 删除只作用于 userData（mkdtempSync 实际返回的精确目录）
    expect(SCRIPT_SRC).toMatch(/rmSync\s*\(\s*userData\s*,\s*\{\s*recursive:\s*true\s*,\s*force:\s*true\s*\}/)
    // 禁止直接递归删除 Temp 根 / os.tmpdir() / tmpRoot
    expect(SCRIPT_SRC).not.toMatch(/rmSync\s*\(\s*os\.tmpdir\s*\(/)
    expect(SCRIPT_SRC).not.toMatch(/rmSync\s*\(\s*tmpRoot\s*,\s*\{\s*recursive:\s*true/)
    // 旧泄漏模式（userData 由 path.join(os.tmpdir()) 生成）已删除
    expect(SCRIPT_SRC).not.toMatch(/userData\s*=\s*path\.join\s*\(\s*os\.tmpdir/)
    // 禁止扫描目录后批量删除历史 grm-abi-probe
    expect(SCRIPT_SRC).not.toMatch(/readdirSync|readdir\s*\(|glob/)
    // 禁止通配符删除 grm-abi-probe-*
    expect(SCRIPT_SRC).not.toMatch(/grm-abi-probe[^'\n]{0,40}\*/)
    // 探针行为保持：仍使用真实 Electron 验证 better-sqlite3，成功判断基于 ABI_PROBE_OK
    expect(SCRIPT_SRC).toMatch(/require\('electron'\)/)
    expect(SCRIPT_SRC).toMatch(/require\('better-sqlite3'\)/)
    expect(SCRIPT_SRC).toMatch(/ABI_PROBE_OK/)
  })
})
