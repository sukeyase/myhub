// @vitest-environment node
/**
 * 第 20 阶段 Round 5 v3 — 路径语义修复测试
 *
 * 覆盖（全部使用临时目录，禁止真实 SaveData）：
 * - 开发布局：configs 解析到项目根/configs
 * - 打包布局：configs 解析到 win-unpacked/configs（external extraFiles），绝不解析到 app.asar
 * - app.asar 无 configs：真实外部配置仍可加载
 * - SaveData cwd 语义：SaveData/... 基于注入 cwd，与应用根/资源目录隔离
 * - SaveData 写入隔离：只在临时 cwd 写入
 * - configs 写入：开发=项目根/configs，打包=win-unpacked/configs，绝不写 app.asar
 * - 绝对路径：输入输出完全一致
 * - Windows 路径：盘符大小写、/ 与 \、normalize、UNC、空/非字符串
 * - 路径穿越 fail-closed：所有逃逸形式拒绝
 * - 打包契约：package.json build.extraFiles from=configs to=configs
 * - 真实配置一致性：PageConfigLoader 逐字段加载真实 configs/pages/*.json（兜底已删除）
 *
 * 测试注入 appRoot/resourcesPath/cwd/isPackaged，不依赖真实 Electron app 对象。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

const require = createRequire(import.meta.url)
// CJS 主进程模块（无 electron 依赖，可注入环境）
const pathResolution = require('../../electron/utils/path-resolution.js')
const fileUtils = require('../../electron/utils/file-utils.js')

const { setPathEnv, clearPathEnv, getPathEnv, resolveJsonFilePath, resolveStaticConfigRoot, isStaticConfigRelativePath } = pathResolution

/** 临时目录管理 */
const tmpDirs: string[] = []
function makeTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grm-r5-path-'))
  tmpDirs.push(dir)
  return dir
}
function ensureDir(p: string) {
  fs.mkdirSync(p, { recursive: true })
}

beforeEach(() => {
  vi.stubEnv('GRM_SMOKE_TEST', undefined)
  vi.stubEnv('GRM_TEMP_DATA_ROOT', undefined)
})

afterEach(() => {
  clearPathEnv()
  vi.unstubAllEnvs()
})
afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* 清理失败忽略 */ }
  }
})

/** 构造 打包布局：win-unpacked/{configs,resources/app.asar} */
function makePackagedLayout(): { unpacked: string, configs: string, asar: string, cwd: string } {
  const unpacked = makeTmp()
  const configs = path.join(unpacked, 'configs')
  const asar = path.join(unpacked, 'resources', 'app.asar')
  const cwd = path.join(makeTmp(), 'runtime-cwd')
  ensureDir(path.join(configs, 'pages'))
  ensureDir(asar) // 模拟 app.asar（目录形态，不含 configs）
  ensureDir(cwd)
  return { unpacked, configs, asar, cwd }
}

/** 构造 开发布局：project/{configs,electron/utils} */
function makeDevLayout(): { project: string, configs: string, cwd: string } {
  const project = makeTmp()
  const configs = path.join(project, 'configs')
  const cwd = path.join(makeTmp(), 'dev-cwd')
  ensureDir(path.join(configs, 'pages'))
  ensureDir(cwd)
  return { project, configs, cwd }
}

// ============================================================================
// 1. 开发布局解析
// ============================================================================
describe('开发布局：configs → 项目根/configs', () => {
  it('模拟 project/electron/utils + project/configs，解析到 project/configs', () => {
    const { project, configs } = makeDevLayout()
    fs.writeFileSync(path.join(configs, 'pages', 'pageOrder.json'), '[]')
    setPathEnv({ appRoot: project, resourcesPath: null, cwd: path.join(makeTmp(), 'cwd') })
    const resolved = resolveJsonFilePath('configs/pages/pageOrder.json')
    expect(resolved.error).toBeUndefined()
    expect(resolved.path).toBe(path.join(project, 'configs', 'pages', 'pageOrder.json'))
  })

  it('开发候选根默认 = path.resolve(__dirname, "../..")（electron/utils → 项目根）', () => {
    clearPathEnv()
    // 未注入时 appRoot = electron/utils/path-resolution.js 上溯两级 = 项目根
    expect(getPathEnv().appRoot).toBe(path.resolve(process.cwd()))
  })
})

// ============================================================================
// 2/3. 打包布局解析 + app.asar 无 configs
// ============================================================================
describe('打包布局：configs → win-unpacked/configs（绝不解析到 app.asar）', () => {
  it('模拟 win-unpacked/{configs/pages/pageOrder.json, resources/app.asar}，解析到 win-unpacked/configs', () => {
    const { unpacked, configs, cwd } = makePackagedLayout()
    fs.writeFileSync(path.join(configs, 'pages', 'pageOrder.json'), '[]')
    setPathEnv({ appRoot: path.join(unpacked, 'resources', 'app.asar'), resourcesPath: path.join(unpacked, 'resources'), cwd })
    const resolved = resolveJsonFilePath('configs/pages/pageOrder.json')
    expect(resolved.error).toBeUndefined()
    expect(resolved.path).toBe(path.join(unpacked, 'configs', 'pages', 'pageOrder.json'))
    // 不得解析到 app.asar 内部
    expect(resolved.path.startsWith(path.join(unpacked, 'resources', 'app.asar') + path.sep)).toBe(false)
  })

  it('app.asar 内没有 configs，external extraFiles configs 存在 → 真实配置仍能加载', async () => {
    const { unpacked, configs, asar, cwd } = makePackagedLayout()
    const realPageOrder = [{ fileName: 'novelPage.json', order: 1, isDefault: true, isHidden: false }]
    fs.writeFileSync(path.join(configs, 'pages', 'pageOrder.json'), JSON.stringify(realPageOrder))
    fs.writeFileSync(path.join(configs, 'pages', 'novelPage.json'), JSON.stringify({ id: 'novels', name: '小说' }))
    // 明确确认 asar 内没有 configs
    expect(fs.existsSync(path.join(asar, 'configs'))).toBe(false)

    setPathEnv({ appRoot: asar, resourcesPath: path.join(unpacked, 'resources'), cwd })
    const result = await fileUtils.readJsonFile('configs/pages/pageOrder.json')
    expect(result.success).toBe(true)
    expect(result.data).toEqual(realPageOrder)
    const novel = await fileUtils.readJsonFile('configs/pages/novelPage.json')
    expect(novel.success).toBe(true)
    expect(novel.data).toEqual({ id: 'novels', name: '小说' })
  })

  it('打包候选根 = path.resolve(resourcesPath, "..")（win-unpacked）', () => {
    const { unpacked, configs, cwd } = makePackagedLayout()
    fs.writeFileSync(path.join(configs, 'pages', 'pageOrder.json'), '[]')
    setPathEnv({ appRoot: path.join(unpacked, 'resources', 'app.asar'), resourcesPath: path.join(unpacked, 'resources'), cwd })
    const root = resolveStaticConfigRoot(getPathEnv())
    expect(root).toBe(path.join(unpacked, 'configs'))
  })
})

// ============================================================================
// 4. SaveData cwd 语义
// ============================================================================
describe('SaveData：相对路径基于 process.cwd()（注入 cwd）', () => {
  it('SaveData/Settings/settings.json → temp/SaveData/Settings/settings.json', () => {
    const cwd = makeTmp()
    setPathEnv({ cwd, appRoot: makeTmp(), resourcesPath: null })
    const resolved = resolveJsonFilePath('SaveData/Settings/settings.json')
    expect(resolved.error).toBeUndefined()
    expect(resolved.path).toBe(path.join(cwd, 'SaveData', 'Settings', 'settings.json'))
  })

  it('其他普通相对路径（mods/...、自定义相对）同样基于 cwd', () => {
    const cwd = makeTmp()
    setPathEnv({ cwd, appRoot: makeTmp(), resourcesPath: null })
    expect(resolveJsonFilePath('mods/plugin/manifest.json').path).toBe(path.join(cwd, 'mods', 'plugin', 'manifest.json'))
    expect(resolveJsonFilePath('SaveData/Game/games.json').path).toBe(path.join(cwd, 'SaveData', 'Game', 'games.json'))
  })

  it('SaveData 路径不会被重定向到应用根或 resources', () => {
    const cwd = makeTmp()
    const { unpacked } = makePackagedLayout()
    setPathEnv({ cwd, appRoot: path.join(unpacked, 'resources', 'app.asar'), resourcesPath: path.join(unpacked, 'resources') })
    const resolved = resolveJsonFilePath('SaveData/Settings/settings.json')
    expect(resolved.path).toBe(path.join(cwd, 'SaveData', 'Settings', 'settings.json'))
    expect(resolved.path.startsWith(unpacked)).toBe(false)
  })
})

// ============================================================================
// 5. SaveData 写入隔离
// ============================================================================
describe('SaveData 写入隔离（只在临时 cwd 写入）', () => {
  it('writeJsonFile(SaveData/...) → 只写注入 cwd；应用根/resources/asar 均无写入', async () => {
    const cwd = makeTmp()
    const appRoot = makeTmp() // 模拟应用根（开发布局）
    const resources = makeTmp() // 模拟 resources 目录
    ensureDir(path.join(appRoot, 'configs'))
    ensureDir(path.join(resources, 'app.asar'))

    setPathEnv({ cwd, appRoot, resourcesPath: resources, isPackaged: false })
    const result = await fileUtils.writeJsonFile('SaveData/Settings/isolation-test.json', { probe: 1 })
    expect(result.success).toBe(true)

    // 只写临时 cwd
    expect(fs.existsSync(path.join(cwd, 'SaveData', 'Settings', 'isolation-test.json'))).toBe(true)
    expect(JSON.parse(fs.readFileSync(path.join(cwd, 'SaveData', 'Settings', 'isolation-test.json'), 'utf8'))).toEqual({ probe: 1 })
    // 应用根没有 SaveData
    expect(fs.existsSync(path.join(appRoot, 'SaveData'))).toBe(false)
    // resources/app.asar 下没有写入
    expect(fs.existsSync(path.join(resources, 'app.asar', 'SaveData'))).toBe(false)
    expect(fs.existsSync(path.join(resources, 'SaveData'))).toBe(false)
  })

  it('打包布局下 SaveData 写入仍基于 cwd，不进 win-unpacked 与 asar', async () => {
    const { unpacked, asar } = makePackagedLayout()
    const cwd = makeTmp()
    setPathEnv({ cwd, appRoot: asar, resourcesPath: path.join(unpacked, 'resources') })
    const result = await fileUtils.writeJsonFile('SaveData/Novel/novels.json', { novels: [] })
    expect(result.success).toBe(true)
    expect(fs.existsSync(path.join(cwd, 'SaveData', 'Novel', 'novels.json'))).toBe(true)
    expect(fs.existsSync(path.join(unpacked, 'SaveData'))).toBe(false)
    expect(fs.existsSync(path.join(asar, 'SaveData'))).toBe(false)
  })

  it('真实项目 SaveData 未访问（database.db 时间戳与文件清单不变）', async () => {
    const repoSaveData = path.resolve(process.cwd(), 'SaveData')
    const dbPath = path.join(repoSaveData, 'database.db')
    if (!fs.existsSync(dbPath)) return // 环境无真实 SaveData 时跳过（本项目存在）

    const before = fs.statSync(dbPath).mtimeMs
    const beforeFiles = fs.readdirSync(repoSaveData).sort()

    const cwd = makeTmp()
    setPathEnv({ cwd, appRoot: makeTmp(), resourcesPath: null })
    await fileUtils.writeJsonFile('SaveData/Settings/never-touch-real.json', { x: 1 })

    expect(fs.statSync(dbPath).mtimeMs).toBe(before)
    expect(fs.readdirSync(repoSaveData).sort()).toEqual(beforeFiles)
    expect(fs.existsSync(path.join(repoSaveData, 'Settings', 'never-touch-real.json'))).toBe(false)
  })
})

// ============================================================================
// 6. configs 写入
// ============================================================================
describe('configs 写入目标（开发=项目根/configs，打包=win-unpacked/configs，绝不写 asar）', () => {
  it('开发布局：写入项目根/configs', async () => {
    const { project, configs } = makeDevLayout()
    setPathEnv({ appRoot: project, resourcesPath: null, cwd: makeTmp() })
    const result = await fileUtils.writeJsonFile('configs/pages/pageOrder.json', { pages: [] })
    expect(result.success).toBe(true)
    expect(fs.existsSync(path.join(configs, 'pages', 'pageOrder.json'))).toBe(true)
    expect(JSON.parse(fs.readFileSync(path.join(configs, 'pages', 'pageOrder.json'), 'utf8'))).toEqual({ pages: [] })
  })

  it('打包布局：写入 win-unpacked/configs，不写 app.asar', async () => {
    const { unpacked, configs, asar, cwd } = makePackagedLayout()
    setPathEnv({ appRoot: asar, resourcesPath: path.join(unpacked, 'resources'), cwd })
    const result = await fileUtils.writeJsonFile('configs/pages/pageOrder.json', { pages: [] })
    expect(result.success).toBe(true)
    expect(fs.existsSync(path.join(configs, 'pages', 'pageOrder.json'))).toBe(true)
    expect(fs.existsSync(path.join(asar, 'configs'))).toBe(false)
    expect(fs.existsSync(path.join(unpacked, 'resources', 'configs'))).toBe(false)
  })

  it('configs 只存在于 app.asar 内时：读取可回退，写入必须结构化失败且绝不写 asar', async () => {
    const unpacked = makeTmp()
    const asar = path.join(unpacked, 'resources', 'app.asar')
    const cwd = makeTmp()
    ensureDir(path.join(asar, 'configs', 'pages'))
    fs.writeFileSync(path.join(asar, 'configs', 'pages', 'pageOrder.json'), JSON.stringify([{ fileName: 'x.json', order: 1, isDefault: true }]))
    setPathEnv({ appRoot: asar, resourcesPath: path.join(unpacked, 'resources'), cwd })

    // 读取：外部 configs 不存在，但 asar 内有 → 只读回退可加载（不破坏既有 asar 内嵌形态）
    const read = await fileUtils.readJsonFile('configs/pages/pageOrder.json')
    expect(read.success).toBe(true)
    expect(read.data).toEqual([{ fileName: 'x.json', order: 1, isDefault: true }])

    // 写入：asar 是只读约束，forWrite 排除 app.asar → 结构化失败，不写任何地方
    const write = await fileUtils.writeJsonFile('configs/pages/new.json', { x: 1 })
    expect(write.success).toBe(false)
    expect(String(write.error)).toContain('静态配置根')
    expect(fs.existsSync(path.join(asar, 'configs', 'pages', 'new.json'))).toBe(false)
    expect(fs.existsSync(path.join(unpacked, 'configs'))).toBe(false)
  })

  it('开发/打包 configs 均缺失：读取与写入都返回结构化失败，不写任何目录', async () => {
    const appRoot = makeTmp() // 无 configs
    const cwd = makeTmp()
    setPathEnv({ appRoot, resourcesPath: null, cwd })
    const read = await fileUtils.readJsonFile('configs/pages/pageOrder.json')
    expect(read.success).toBe(false)
    expect(String(read.error)).toContain('静态配置根')
    const write = await fileUtils.writeJsonFile('configs/pages/pageOrder.json', { a: 1 })
    expect(write.success).toBe(false)
    expect(String(write.error)).toContain('静态配置根')
    expect(fs.existsSync(path.join(appRoot, 'configs'))).toBe(false)
    expect(fs.existsSync(path.join(cwd, 'configs'))).toBe(false)
  })
})

// ============================================================================
// 7. 绝对路径
// ============================================================================
describe('绝对路径：输入输出完全一致', () => {
  it('Windows 盘符绝对路径（正斜杠/反斜杠）原样返回', () => {
    setPathEnv({ cwd: makeTmp(), appRoot: makeTmp(), resourcesPath: null })
    const cases = [
      'C:\\Users\\me\\file.json',
      'c:\\users\\me\\file.json',
      'D:/data/file.json',
      'd:/data/file.json',
      'E:\\a\\b\\c.json',
    ]
    for (const p of cases) {
      const resolved = resolveJsonFilePath(p)
      expect(resolved.error).toBeUndefined()
      expect(resolved.path).toBe(p)
    }
  })

  it('UNC 路径原样返回', () => {
    setPathEnv({ cwd: makeTmp(), appRoot: makeTmp(), resourcesPath: null })
    const unc = '\\\\server\\share\\folder\\file.json'
    const resolved = resolveJsonFilePath(unc)
    expect(resolved.error).toBeUndefined()
    expect(resolved.path).toBe(unc)
  })

  it('URL/协议路径原样返回', () => {
    setPathEnv({ cwd: makeTmp(), appRoot: makeTmp(), resourcesPath: null })
    for (const p of ['file:///C:/x/y.json', 'https://example.com/a.json', 'archive://C:/x.cbz/1.png']) {
      expect(resolveJsonFilePath(p).path).toBe(p)
    }
  })
})

// ============================================================================
// 8. Windows 路径
// ============================================================================
describe('Windows 路径细节', () => {
  it('混合斜杠 configs 路径解析一致', () => {
    const { project, configs } = makeDevLayout()
    setPathEnv({ appRoot: project, resourcesPath: null, cwd: makeTmp() })
    const fwd = resolveJsonFilePath('configs/pages/pageOrder.json')
    const bwd = resolveJsonFilePath('configs\\pages\\pageOrder.json')
    expect(fwd.path).toBe(path.join(configs, 'pages', 'pageOrder.json'))
    expect(bwd.path).toBe(fwd.path)
  })

  it('盘符大小写不影响绝对路径判定', () => {
    setPathEnv({ cwd: makeTmp(), appRoot: makeTmp(), resourcesPath: null })
    expect(resolveJsonFilePath('C:\\X\\y.json').path).toBe('C:\\X\\y.json')
    expect(resolveJsonFilePath('c:\\x\\y.json').path).toBe('c:\\x\\y.json')
  })

  it.skipIf(process.platform !== 'win32')('configs 前缀大小写不敏感（Windows）', () => {
    const { project, configs } = makeDevLayout()
    setPathEnv({ appRoot: project, resourcesPath: null, cwd: makeTmp() })
    const resolved = resolveJsonFilePath('CONFIGS/pages/pageOrder.json')
    expect(resolved.error).toBeUndefined()
    expect(resolved.path.toLowerCase()).toBe(path.join(configs, 'pages', 'pageOrder.json').toLowerCase())
  })

  it.skipIf(process.platform === 'win32')('POSIX rejects uppercase CONFIGS rather than changing config containment', () => {
    const { project } = makeDevLayout()
    setPathEnv({ appRoot: project, resourcesPath: null, cwd: makeTmp() })
    const resolved = resolveJsonFilePath('CONFIGS/pages/pageOrder.json')
    expect(resolved.path).toBeNull()
    expect(resolved.error).toContain('逃逸')
  })

  it('空字符串与非字符串输入 → 结构化错误（fail-closed）', () => {
    setPathEnv({ cwd: makeTmp(), appRoot: makeTmp(), resourcesPath: null })
    for (const bad of ['', undefined, null, 123, {}, []]) {
      const resolved = resolveJsonFilePath(bad as any)
      expect(resolved.path).toBeNull()
      expect(typeof resolved.error).toBe('string')
      expect(resolved.error!.length).toBeGreaterThan(0)
    }
    // 写入同样结构化失败且不抛异常
    return fileUtils.writeJsonFile('', { a: 1 }).then((r: { success: boolean; error: string }) => {
      expect(r.success).toBe(false)
    })
  })
})

// ============================================================================
// 9. 路径穿越 fail-closed
// ============================================================================
describe('路径穿越 fail-closed（不得逃逸 configs 根）', () => {
  const escapes = [
    'configs/../SaveData',
    'configs/pages/../../SaveData',
    'configs\\pages\\..\\..\\SaveData',
    'configs/../../..',
    'configs/..',
    'configs/../../configs/secret.json',
    'CONFIGS/../../SaveData',
    'CONFIGS\\..\\..\\SaveData',
    'configs\\..\\SaveData',
  ]

  it.each(escapes)('逃逸形式被拒绝: %s', (p) => {
    const { project } = makeDevLayout()
    setPathEnv({ appRoot: project, resourcesPath: null, cwd: makeTmp() })
    const resolved = resolveJsonFilePath(p)
    expect(resolved.path).toBeNull()
    expect(String(resolved.error)).toContain('逃逸')
    // 绝不解析到 configs 根内部或之外
    expect(String(resolved.error)).not.toContain(path.join(project, 'configs'))
  })

  it('写路径逃逸同样被拒绝', async () => {
    const project = makeTmp() // 不预创建任何 configs/SaveData
    const cwd = makeTmp()
    setPathEnv({ appRoot: project, resourcesPath: null, cwd })
    const result = await fileUtils.writeJsonFile('configs/../../SaveData/evil.json', { x: 1 })
    expect(result.success).toBe(false)
    expect(String(result.error)).toContain('逃逸')
    // 项目根与 cwd 均未产生任何写入
    expect(fs.existsSync(path.join(project, 'SaveData', 'evil.json'))).toBe(false)
    expect(fs.existsSync(path.join(project, 'configs'))).toBe(false)
    expect(fs.existsSync(path.join(cwd, 'SaveData', 'evil.json'))).toBe(false)
  })

  it('isStaticConfigRelativePath 对合法路径放行、对逃逸路径拒绝', () => {
    expect(isStaticConfigRelativePath('configs/pages/pageOrder.json')).toBe(true)
    expect(isStaticConfigRelativePath('configs/./pages/pageOrder.json')).toBe(true)
    expect(isStaticConfigRelativePath('configs/pages/../pages/pageOrder.json')).toBe(true)
    expect(isStaticConfigRelativePath('configs/../SaveData')).toBe(false)
    expect(isStaticConfigRelativePath('configs/pages/../../SaveData')).toBe(false)
    expect(isStaticConfigRelativePath('SaveData/Settings/settings.json')).toBe(false)
    expect(isStaticConfigRelativePath('')).toBe(false)
    expect(isStaticConfigRelativePath(null as any)).toBe(false)
  })

  it('规范化后的合法 configs 路径仍解析在根内', () => {
    const { project, configs } = makeDevLayout()
    setPathEnv({ appRoot: project, resourcesPath: null, cwd: makeTmp() })
    const resolved = resolveJsonFilePath('configs/pages/../pages/pageOrder.json')
    expect(resolved.error).toBeUndefined()
    expect(resolved.path).toBe(path.join(configs, 'pages', 'pageOrder.json'))
  })
})

// ============================================================================
// 10. 打包契约（package.json build.extraFiles）
// ============================================================================
describe('打包契约：build.extraFiles from=configs to=configs', () => {
  it('package.json 的 extraFiles 与 resolver 打包根契约一致', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'))
    const extra = pkg.build?.extraFiles as Array<{ from?: string; to?: string }>
    expect(Array.isArray(extra)).toBe(true)
    const configsEntry = extra.find((e) => e.from === 'configs' && e.to === 'configs')
    expect(configsEntry).toBeTruthy()
    // 打包根 = path.resolve(resourcesPath, '..')，external configs 位于 win-unpacked/configs
    expect(String(pkg.build?.directories?.output)).toContain('dist-electron')
  })
})

// ============================================================================
// 11. 真实配置一致性（PageConfigLoader 逐字段加载真实 JSON；内置兜底已删除）
// ============================================================================
describe('真实配置一致性：PageConfigLoader 逐字段加载 configs/pages/*.json', () => {
  it('真实 pageOrder + 全部页面 JSON 逐字段一致（10 页、顺序与资源类型真实）', async () => {
    const realConfigsDir = path.resolve(process.cwd(), 'configs', 'pages')
    const pageOrder = JSON.parse(fs.readFileSync(path.join(realConfigsDir, 'pageOrder.json'), 'utf8')) as Array<{
      fileName: string, order: number, isDefault: boolean, isHidden?: boolean
    }>
    expect(pageOrder.length).toBeGreaterThanOrEqual(10)

    // 模拟 electronAPI.readJsonFile → 真实读取仓库 configs（只读）
    const realReader = async (filePath: string) => {
      const m = /^configs\/pages\/([A-Za-z0-9._-]+\.json)$/.exec(filePath)
      if (!m) return { success: false, error: `非配置路径: ${filePath}` }
      const full = path.join(realConfigsDir, m[1])
      if (!fs.existsSync(full)) return { success: false, error: '文件不存在' }
      return { success: true, data: JSON.parse(fs.readFileSync(full, 'utf8')) }
    }
    ;(globalThis as any).window = {
      electronAPI: {
        readJsonFile: realReader,
        writeJsonFile: async () => ({ success: true }),
      },
    }
    vi.resetModules()
    const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    ;(PageConfigLoader as unknown as { instance: unknown }).instance = null
    const loader = PageConfigLoader.getInstance()
    await loader.ready()

    const metas = loader.getAllPageConfigs()
    expect(metas).toHaveLength(pageOrder.length)

    // 顺序与 pageOrder 一致
    expect(metas.map((m) => m.order)).toEqual(pageOrder.map((o) => o.order))

    // 逐字段与真实 JSON 一致（不再有手写第二套兜底）
    for (const meta of metas) {
      const orderEntry = pageOrder.find((o) => o.order === meta.order)!
      const real = JSON.parse(fs.readFileSync(path.join(realConfigsDir, orderEntry.fileName), 'utf8'))
      expect(meta.config).toEqual(real)
      expect(meta.isDefault).toBe(orderEntry.isDefault)
      expect(meta.isHidden).toBe(orderEntry.isHidden)
    }

    // 真实配置保证空页添加/批量导入入口（novelPage.json 的 toolbar 契约）
    const novels = loader.getPageConfig('novels')
    expect(novels).toBeTruthy()
    expect(novels!.resourceTypes).toEqual(['Novel'])
    const toolbar = loader.getToolbarConfig('novels')
    expect(toolbar!.items.some((i) => i.action === 'showAddDialog')).toBe(true)
    expect(toolbar!.items.some((i) => i.action === 'showBatchImportDialog')).toBe(true)
    expect(loader.getToolbarConfig('novels')!.pageType).toBe('novels')
    delete (globalThis as any).window
  })

  it('真实配置缺失 → 结构化错误 + 空配置（不静默替换页面资源类型/工具栏）', async () => {
    ;(globalThis as any).window = {
      electronAPI: {
        readJsonFile: async () => ({ success: false, error: 'configs 不可读' }),
        writeJsonFile: async () => ({ success: true }),
      },
    }
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.resetModules()
    const { PageConfigLoader } = await import('../configs/pages/PageConfigLoader')
    ;(PageConfigLoader as unknown as { instance: unknown }).instance = null
    const loader = PageConfigLoader.getInstance()
    await loader.ready()
    expect(loader.getAllPageConfigs()).toHaveLength(0)
    expect(loader.getPageConfig('novels')).toBeUndefined()
    expect(loader.getToolbarConfig('novels')).toBeNull()
    // 结构化错误已记录（不静默）
    expect(errorSpy.mock.calls.some((c) => String(c[0]).includes('PageConfigLoader'))).toBe(true)
    errorSpy.mockRestore()
    delete (globalThis as any).window
  })
})
