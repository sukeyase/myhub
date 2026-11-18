/**
 * Round 5B — 截图脚本失败关闭（fail-closed）安全测试
 *
 * 覆盖（针对 scripts/round5b-screenshot-main.js 的整改）：
 * - 纯路径/配置校验模块（round5b-screenshot-validation.cjs）逐项安全断言；
 * - 主脚本静态接线契约（chdir 失败必须终止 / userData 校验 / cwd 校验 /
 *   隔离完成前不进入窗口阶段 / 任一截图失败最终非 0）；
 * - preload 保持纯 mock、不 require fs / better-sqlite3 / ipcRenderer；
 * - 主脚本与 preload 不加载 electron/main.js、不 require better-sqlite3；
 * - 测试自身隔离：只使用 os.tmpdir() 下的临时子目录，绝不访问真实 SaveData / database.db。
 *
 * 不启动真实 Electron；全部为纯函数 + 源码契约断言。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { resolve, join, dirname, sep, isAbsolute, parse } from 'node:path'
import validation from '../../scripts/round5b-screenshot-validation.cjs'

const PROJECT_ROOT = process.cwd()
const EXPECTED_OUT_DIR = resolve(PROJECT_ROOT, '..', 'deepseek-tasks', 'results', 'round5b-screenshots')
const MAIN_SRC = () => readFileSync(resolve(PROJECT_ROOT, 'scripts/round5b-screenshot-main.js'), 'utf8')
const PRELOAD_SRC = () => readFileSync(resolve(PROJECT_ROOT, 'scripts/round5b-screenshot-preload.js'), 'utf8')
const VALIDATION_SRC = () => readFileSync(resolve(PROJECT_ROOT, 'scripts/round5b-screenshot-validation.cjs'), 'utf8')

// 合法截图配置（全部字段为白名单值）
const GOOD_CFG = {
  file: 'home-a-1280-100.png',
  theme: 'a',
  locale: 'zh-CN',
  width: 1280,
  height: 800,
  zoom: 100,
  route: '#/home',
  mode: 'light',
}

let distRoot = ''
let tempUnderSys = ''

beforeAll(() => {
  // 测试自身隔离：仅在 os.tmpdir() 下创建临时目录，绝不触碰项目 SaveData
  distRoot = mkdtempSync(join(tmpdir(), 'r5b-dist-'))
  mkdirSync(join(distRoot, 'dist'), { recursive: true })
  writeFileSync(join(distRoot, 'dist', 'index.html'), '<!doctype html><title>x</title>')
  tempUnderSys = mkdtempSync(join(tmpdir(), 'r5b-temp-'))
})

afterAll(() => {
  const tempBase = resolve(tmpdir())
  for (const root of [distRoot, tempUnderSys]) {
    const ownedRoot = root ? resolve(root) : ''
    if (ownedRoot && ownedRoot !== tempBase && ownedRoot.startsWith(tempBase + sep)) rmSync(ownedRoot, { recursive: true, force: true })
  }
})

describe('Round 5B 截图 — 缺少环境变量立即失败', () => {
  it('1. R5B_SHOTS / R5B_TEMP_DIR / R5B_OUT_DIR / R5B_DIST_INDEX 任一缺失都返回 ok:false', () => {
    expect(validation.validateShots(undefined).ok).toBe(false)
    expect(validation.validateShots('').ok).toBe(false)
    expect(validation.resolveTempRoot(undefined, { projectRoot: PROJECT_ROOT }).ok).toBe(false)
    expect(validation.resolveTempRoot('', { projectRoot: PROJECT_ROOT }).ok).toBe(false)
    expect(validation.resolveOutDir(undefined, validation.ALLOWED_OUT_DIR).ok).toBe(false)
    expect(validation.resolveDistIndex(undefined, PROJECT_ROOT).ok).toBe(false)
  })

  it('1b. 主脚本通过校验模块处理缺失变量（校验在创建窗口之前）', () => {
    const src = MAIN_SRC()
    // 主脚本把四个环境变量交给纯校验函数；失败路径调用 exitFailure → app.exit(1)
    expect(src).toContain('validation.validateShots(process.env.R5B_SHOTS)')
    expect(src).toContain('validation.resolveTempRoot(process.env.R5B_TEMP_DIR')
    expect(src).toContain('validation.resolveOutDir(process.env.R5B_OUT_DIR')
    expect(src).toContain('validation.resolveDistIndex(process.env.R5B_DIST_INDEX')
    expect(src).toContain('function exitFailure(errors)')
    expect(src).toContain('app.exit(1)')
  })
})

describe('Round 5B 截图 — 非法 JSON 立即终止', () => {
  it('2. 非 JSON / 非数组 → parseShots/validateShots 失败', () => {
    expect(validation.validateShots('not json').ok).toBe(false)
    expect(validation.validateShots('{ "a": 1 }').ok).toBe(false) // 对象而非数组
    expect(validation.validateShots('42').ok).toBe(false)
    expect(validation.validateShots('null').ok).toBe(false)
    expect(validation.validateShots('[1, 2, 3]').ok).toBe(false) // 数组但元素非法
  })

  it('2b. 空数组 → validateShots 必须拒绝（直接测试校验函数行为），并给出稳定错误文本', () => {
    const r = validation.validateShots('[]')
    expect(r.ok).toBe(false)
    expect(r.error).toBe('R5B_SHOTS 至少需要一个截图配置')
    // parseShots 本身仍接受空数组（合法 JSON），但 validateShots 在业务层拒绝
    const p = validation.parseShots('[]')
    expect(p.ok).toBe(true)
    expect(p.configs).toHaveLength(0)
  })

  it('2c. 主脚本第二层防御：校验异常返回空 configs 也必须立即失败（EMPTY_SHOTS）', () => {
    const src = MAIN_SRC()
    expect(src).toContain("if (!Array.isArray(shots.configs) || shots.configs.length === 0) {")
    expect(src).toContain("code: 'EMPTY_SHOTS'")
    expect(src).toContain("'R5B_SHOTS 至少需要一个截图配置'")
  })
})

describe('Round 5B 截图 — R5B_TEMP_DIR 安全约束', () => {
  it('3. tempRoot 指向项目根目录 → 拒绝', () => {
    const r = validation.resolveTempRoot(PROJECT_ROOT, { projectRoot: PROJECT_ROOT })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toMatch(/禁止|必须/)
  })

  it('4. tempRoot 指向项目内任意目录（含 SaveData）→ 拒绝', () => {
    expect(validation.resolveTempRoot(join(PROJECT_ROOT, 'SaveData'), { projectRoot: PROJECT_ROOT }).ok).toBe(false)
    expect(validation.resolveTempRoot(join(PROJECT_ROOT, 'scripts'), { projectRoot: PROJECT_ROOT }).ok).toBe(false)
    expect(validation.resolveTempRoot(join(PROJECT_ROOT, 'tmp', 'deep'), { projectRoot: PROJECT_ROOT }).ok).toBe(false)
  })

  it('5. tempRoot 不位于系统临时目录 → 拒绝', () => {
    const outside = resolve(tmpdir(), '..', 'r5b-outside-temp')
    const r = validation.resolveTempRoot(outside, { projectRoot: PROJECT_ROOT })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toMatch(/系统临时目录/)
  })

  it('5b. tempRoot 等于系统临时目录本身（非独立子目录）→ 拒绝', () => {
    const r = validation.resolveTempRoot(tmpdir(), { projectRoot: PROJECT_ROOT })
    expect(r.ok).toBe(false)
    expect(String(r.error)).toMatch(/独立子目录/)
  })

  it('5c. tempRoot 指向用户主目录 / 文件系统根目录 → 拒绝', () => {
    expect(validation.resolveTempRoot(homedir(), { projectRoot: PROJECT_ROOT }).ok).toBe(false)
    expect(validation.resolveTempRoot(parse(PROJECT_ROOT).root, { projectRoot: PROJECT_ROOT }).ok).toBe(false)
  })

  it('5d. tempRoot 位于系统临时目录下的独立子目录 → 通过并给出专用 userData 子目录', () => {
    const r = validation.resolveTempRoot(tempUnderSys, { projectRoot: PROJECT_ROOT })
    expect(r.ok).toBe(true)
    expect(r.tempRoot).toBe(tempUnderSys)
    expect(r.userDataDir).toBe(join(tempUnderSys, 'userData'))
  })
})

describe('Round 5B 截图 — chdir / userData / cwd 失败必须终止（静态接线契约）', () => {
  it('6. process.chdir 失败必须终止（try/catch → exitFailure → app.exit(1)）', () => {
    const src = MAIN_SRC()
    // chdir 必须在 try/catch 中，失败走 exitFailure
    expect(src).toMatch(/try\s*\{[\s\S]*?process\.chdir\(temp\.tempRoot\)[\s\S]*?\}\s*catch/)
    expect(src).toMatch(/catch \(e\)\s*\{[\s\S]*?exitFailure\(\[\{ code: 'CHDIR_FAILED'/)
  })

  it('7. userData 校验失败必须终止（getPath 与期望不一致 → exitFailure）', () => {
    const src = MAIN_SRC()
    expect(src).toContain("app.setPath('userData', temp.userDataDir)")
    expect(src).toContain("app.getPath('userData')")
    expect(src).toMatch(/USERDATA_MISMATCH/)
  })

  it('7b. 隔离完成后读取 cwd 确认与临时目录一致，不一致立即终止', () => {
    const src = MAIN_SRC()
    expect(src).toContain('process.chdir(temp.tempRoot)')
    expect(src).toContain('process.cwd()')
    expect(src).toMatch(/CWD_MISMATCH/)
  })

  it('7c. 隔离完成前绝不创建 BrowserWindow（窗口创建代码与 whenReady 均在 chdir/cwd 校验之后）', () => {
    const src = MAIN_SRC()
    const chdirIdx = src.indexOf('process.chdir(')
    const cwdIdx = src.indexOf('process.cwd()')
    const whenReadyIdx = src.indexOf('app.whenReady()')
    const browserWindowIdx = src.indexOf('new BrowserWindow(')
    expect(chdirIdx).toBeGreaterThan(-1)
    expect(cwdIdx).toBeGreaterThan(-1)
    // 隔离校验（chdir / cwd 一致）先于窗口创建代码
    expect(browserWindowIdx).toBeGreaterThan(cwdIdx)
    expect(browserWindowIdx).toBeGreaterThan(chdirIdx)
    // 窗口阶段（app.whenReady）只在隔离完成后注册
    expect(whenReadyIdx).toBeGreaterThan(cwdIdx)
    // 创建窗口的 shoot 只在 whenReady 回调内被调用（隔离后唯一入口）
    expect(src.slice(whenReadyIdx)).toContain('await shoot(cfg)')
  })
})

describe('Round 5B 截图 — R5B_OUT_DIR 白名单', () => {
  it('8. outDir 必须与白名单输出目录（规范化后完全相同）一致', () => {
    expect(validation.ALLOWED_OUT_DIR).toBe(EXPECTED_OUT_DIR)
    expect(validation.resolveOutDir(EXPECTED_OUT_DIR, EXPECTED_OUT_DIR).ok).toBe(true)
    // 任意输出目录一律拒绝
    expect(validation.resolveOutDir('C:\\somewhere', validation.ALLOWED_OUT_DIR).ok).toBe(false)
    expect(validation.resolveOutDir(join(dirname(validation.ALLOWED_OUT_DIR), 'other'), validation.ALLOWED_OUT_DIR).ok).toBe(false)
    expect(validation.resolveOutDir(join(tmpdir(), 'r5b-out'), validation.ALLOWED_OUT_DIR).ok).toBe(false)
  })
})

describe('Round 5B 截图 — R5B_DIST_INDEX 约束', () => {
  it('9. distIndex 必须是绝对路径、指向项目构建产物 dist/index.html、已存在普通文件', () => {
    // 正确：临时项目根的 dist/index.html
    const good = validation.resolveDistIndex(join(distRoot, 'dist', 'index.html'), distRoot)
    expect(good.ok).toBe(true)
    expect(good.index).toBe(join(distRoot, 'dist', 'index.html'))
    // 相对路径拒绝
    expect(validation.resolveDistIndex('dist/index.html', distRoot).ok).toBe(false)
    // 不指向 dist/index.html 拒绝
    expect(validation.resolveDistIndex(join(distRoot, 'index.html'), distRoot).ok).toBe(false)
    expect(validation.resolveDistIndex(join(distRoot, 'dist', 'other.html'), distRoot).ok).toBe(false)
    // 不存在拒绝
    expect(validation.resolveDistIndex(join(distRoot, 'dist', 'missing.html'), distRoot).ok).toBe(false)
  })
})

describe('Round 5B 截图 — 文件名安全', () => {
  const base = { theme: 'a', locale: 'zh-CN', width: 1280, height: 800 }
  const goodFiles = ['home-a-1280.png', 'search-b-1.png', 'ab.png', 'a-1.png', 'x_y.png']
  const badFiles = [
    '../evil.png',
    '..\\evil.png',
    'a/b.png',
    'a\\b.png',
    'a/../../x.png',
    '/etc/passwd.png',
    'C:\\x.png',
    'D:evil.png',
    'https://evil.example/x.png',
    'http://127.0.0.1/x.png',
    'data:image/png;base64,AAAA',
    'file:///etc/x.png',
    'javascript:alert(1).png',
    'x.jpg',
    'x.jpeg',
    'x.PNG',
    'x',
    'x.png ',
    '.png',
    '..png',
    'a b.png',
  ]

  it('10-12. 目录穿越 / 绝对路径 / URL·data·file·javascript 文件名一律拒绝', () => {
    for (const file of badFiles) {
      const r = validation.validateShotConfig({ ...base, file })
      expect(r.ok, `应拒绝文件名: ${JSON.stringify(file)}`).toBe(false)
    }
  })

  it('13. 非 .png 后缀一律拒绝；合法安全 .png 通过', () => {
    for (const file of ['x.jpg', 'x.PNG', 'x.svg', 'x.png2', 'x.psd', 'png']) {
      expect(validation.validateShotConfig({ ...base, file }).ok, `应拒绝: ${file}`).toBe(false)
    }
    for (const file of goodFiles) {
      expect(validation.validateShotConfig({ ...base, file }).ok, `应通过: ${file}`).toBe(true)
    }
  })
})

describe('Round 5B 截图 — theme / locale / 宽高 / zoom / route / 面板白名单', () => {
  const base = { file: 'x.png', width: 1280, height: 800 }

  it('14. theme 只允许 a|b|d', () => {
    for (const theme of ['a', 'b', 'd']) expect(validation.validateShotConfig({ ...base, theme }).ok, theme).toBe(true)
    for (const theme of ['c', 'z', 'A', 'auto', 'custom', '', null, 1]) {
      expect(validation.validateShotConfig({ ...base, theme }).ok, String(theme)).toBe(false)
    }
  })

  it('15. locale 只允许 zh-CN | zh-TW | en | ja', () => {
    for (const locale of ['zh-CN', 'zh-TW', 'en', 'ja']) {
      expect(validation.validateShotConfig({ ...base, locale }).ok, locale).toBe(true)
    }
    for (const locale of ['fr', 'de', 'en-US', 'zh', '', null]) {
      expect(validation.validateShotConfig({ ...base, locale }).ok, String(locale)).toBe(false)
    }
  })

  it('16. width / height 必须是有限整数且在合理范围', () => {
    expect(validation.validateShotConfig({ ...base, width: 1280, height: 800 }).ok).toBe(true)
    for (const w of [-1, 0, 1, 319, 4097, 100.5, Number.NaN, Number.POSITIVE_INFINITY, '1280', null]) {
      expect(validation.validateShotConfig({ ...base, width: w, height: 800 }).ok, `width=${String(w)}`).toBe(false)
    }
    for (const h of [-1, 319, 4097, 100.5, '800', undefined]) {
      expect(validation.validateShotConfig({ ...base, width: 1280, height: h }).ok, `height=${String(h)}`).toBe(false)
    }
  })

  it('17. zoom 只允许 100 | 125 | 150 | 200', () => {
    for (const zoom of [100, 125, 150, 200]) expect(validation.validateShotConfig({ ...base, zoom }).ok, String(zoom)).toBe(true)
    for (const zoom of [80, 110, 175, 300, '100', 0, null]) {
      expect(validation.validateShotConfig({ ...base, zoom }).ok, String(zoom)).toBe(false)
    }
  })

  it('18. route 只允许安全 hash 路由，拒绝脚本 / 协议 / 绝对路径 / 穿越', () => {
    for (const route of ['#/home', '#/search', '#/search?q=游戏', '#/games', '#/category/custom-123', '#/videos?x=1&y=2']) {
      expect(validation.validateShotConfig({ ...base, route }).ok, route).toBe(true)
    }
    for (const route of [
      'javascript:alert(1)',
      'https://evil.example/x',
      'http://127.0.0.1/x',
      'data:text/html;base64,AAAA',
      'file:///etc/x',
      '/etc/passwd',
      'C:\\x',
      '../..',
      '#/../secret',
      '#/a b',
      '#a',
      '',
      42,
    ]) {
      expect(validation.validateShotConfig({ ...base, route }).ok, String(route)).toBe(false)
    }
  })

  it('18b. 面板状态只允许预定义值', () => {
    expect(validation.validateShotConfig({ ...base, leftPanel: 'hidden' }).ok).toBe(true)
    expect(validation.validateShotConfig({ ...base, rightPanel: 'open' }).ok).toBe(true)
    expect(validation.validateShotConfig({ ...base, sidebar: 'hidden' }).ok).toBe(true)
    for (const [k, bad] of [
      ['leftPanel', 'open'],
      ['leftPanel', 'expanded'],
      ['rightPanel', 'hidden'],
      ['rightPanel', 'expanded'],
      ['sidebar', 'visible'],
      ['sidebar', 'open'],
    ]) {
      expect(validation.validateShotConfig({ ...base, [k]: bad }).ok, `${k}=${bad}`).toBe(false)
    }
    for (const mode of ['light', 'dark', 'system']) {
      expect(validation.validateShotConfig({ ...base, mode }).ok, mode).toBe(true)
    }
    for (const mode of ['blue', '', 1, null]) {
      expect(validation.validateShotConfig({ ...base, mode }).ok, String(mode)).toBe(false)
    }
  })
})

describe('Round 5B 截图 — 写入路径防目录穿越', () => {
  it('13b. resolveShotOutPath 用 path.resolve(outDir, file) 后确认父目录与规范化输出目录一致', () => {
    const out = validation.ALLOWED_OUT_DIR
    const good = validation.resolveShotOutPath(out, GOOD_CFG)
    expect(good.ok).toBe(true)
    expect(good.out).toBe(resolve(out, GOOD_CFG.file))
    expect(dirname(good.out)).toBe(out)
    // 目录穿越配置：file 校验已拒绝；再保险断言父目录一致性
    const evil = validation.resolveShotOutPath(out, { ...GOOD_CFG, file: '..\\escape.png' })
    expect(evil.ok).toBe(false)
  })
})

describe('Round 5B 截图 — 整体失败关闭与合法进入执行阶段', () => {
  it('19. 成功条件 = 无失败 且 结果数量等于配置数量 且 至少一张 PNG（不允许 0 张截图成功）', () => {
    const src = MAIN_SRC()
    // 最终成功条件必须同时满足：errors.length===0、results.length===shots.configs.length、results.length>0
    expect(src).toContain('errors.length === 0 && results.length === shots.configs.length && results.length > 0')
    expect(src).toContain('app.exit(ok ? 0 : 1)')
    // 失败时不把视觉验收标记为完成
    expect(src).toContain('errors')
    expect(src).not.toContain('windowsVisualAcceptanceComplete = true')
  })

  it('19b. 成功与失败路径都关闭所有窗口（shoot finally + whenReady 收尾）', () => {
    const src = MAIN_SRC()
    expect(src).toMatch(/finally\s*\{[\s\S]*?win\.destroy\(\)/)
    expect(src).toContain('BrowserWindow.getAllWindows()')
  })

  it('19c. 主脚本不加载 electron/main.js、不 require better-sqlite3、不做递归删除', () => {
    const src = MAIN_SRC()
    expect(src).not.toMatch(/require\(['"]\.\.?\/electron\/main/)
    // 只检查真实 require，避免命中注释中的“不 require better-sqlite3”说明
    expect(src).not.toMatch(/require\(['"]better-sqlite3['"]\)/)
    expect(src).not.toMatch(/rm -rf|rmSync|removeSync|recursive:\s*true/)
  })

  it('20. 合法配置经完整校验链通过（进入截图执行阶段的前提满足）', () => {
    const shots = validation.validateShots(JSON.stringify([GOOD_CFG]))
    expect(shots.ok).toBe(true)
    expect(shots.configs).toHaveLength(1)
    const temp = validation.resolveTempRoot(tempUnderSys, { projectRoot: PROJECT_ROOT })
    expect(temp.ok).toBe(true)
    const out = validation.resolveOutDir(validation.ALLOWED_OUT_DIR, validation.ALLOWED_OUT_DIR)
    expect(out.ok).toBe(true)
    const dist = validation.resolveDistIndex(join(distRoot, 'dist', 'index.html'), distRoot)
    expect(dist.ok).toBe(true)
    const shotPath = validation.resolveShotOutPath(out.outDir, GOOD_CFG)
    expect(shotPath.ok).toBe(true)
  })

  it('21. 测试自身隔离：测试用的临时目录位于系统临时目录之下，不是项目目录 / SaveData', () => {
    expect(isAbsolute(distRoot)).toBe(true)
    expect(isAbsolute(tempUnderSys)).toBe(true)
    expect(distRoot.startsWith(tmpdir() + sep)).toBe(true)
    expect(tempUnderSys.startsWith(tmpdir() + sep)).toBe(true)
    expect(distRoot).not.toBe(PROJECT_ROOT)
    expect(distRoot).not.toContain(join(PROJECT_ROOT, 'SaveData'))
    // 真实数据库路径不被任何测试触及：断言不会把真实 SaveData 传给校验模块
    const realSave = join(PROJECT_ROOT, 'SaveData', 'database.db')
    expect(distRoot + sep).not.toContain(realSave)
  })
})

describe('Round 5B 截图 — preload 纯 mock，绝不落盘', () => {
  it('preload 不 require fs / better-sqlite3 / ipcRenderer，无真实 IPC / 文件写', () => {
    const src = PRELOAD_SRC()
    expect(src).not.toMatch(/require\(['"]fs['"]\)/)
    expect(src).not.toMatch(/require\(['"]better-sqlite3['"]\)/)
    expect(src).not.toContain('ipcRenderer')
    expect(src).not.toContain('ipcMain')
    expect(src).not.toMatch(/writeFile|appendFile|createWriteStream|readFileSync/)
    expect(src).toContain('contextBridge.exposeInMainWorld')
    // 数据方法保持受控 mock：搜索/分类/文件夹/收藏/最近/数据库读取全部返回受控空值
    expect(src).toContain('searchQuery')
    expect(src).toContain('sqliteGetCategories')
    expect(src).toContain('folderChildren')
    expect(src).toContain('sqliteGetFavorites')
    expect(src).toContain('sqliteGetRecent')
    expect(src).toContain('sqliteGetSettings')
  })

  it('校验模块自身是纯 Node，不依赖 electron', () => {
    const src = VALIDATION_SRC()
    expect(src).not.toContain("require('electron')")
    expect(src).not.toContain('BrowserWindow')
    expect(src).not.toContain('better-sqlite3')
  })
})
