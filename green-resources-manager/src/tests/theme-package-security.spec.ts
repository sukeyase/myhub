/**
 * 主题包安全框架（设计报告 §12.2 theme-package-security.spec.ts，§10.6 全约束）
 *
 * 进程边界（第 21 阶段修复版）：
 * - 纯共享 schema/校验 → src/types/themePackage（无 Node/Electron 依赖）；
 * - fs 实现镜像 → electron/services/theme-package-loader.js（主进程，require 加载）；
 * - IPC + sender 校验 → electron/ipc/theme-package-handlers.js（见 theme-package-ipc-contract.spec.ts）。
 *
 * 测试主题根必须显式注入（mkdtemp 临时目录）；缺少测试根时 fail-closed；
 * 禁止通过 cwd 意外指向真实 SaveData。Windows junction 因权限不能运行时明确 skip。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { execFileSync } from 'node:child_process'
import {
  THEME_PUBLIC_ERROR_CODES,
  BUILTIN_ICON_PACK_IDS,
  MAX_IMAGE_DIMENSION,
  MAX_THEME_FILE_COUNT,
  MAX_THEME_FILE_SIZE,
  MAX_THEME_TOTAL_SIZE,
  MAX_IMAGE_HEADER_READ,
  isSafeThemeRelativePath,
  isUnsafeValueString,
  isUrlOrProtocol,
  isWithinRoot,
  isValidThemeIdSyntax,
  isValidThemeColor,
  normalizePathForCompare,
  parseImageSizeFromBuffer,
  validateManifest,
  type ThemePublicError,
} from '../types/themePackage'
import { sanitizeThemeError } from '../utils/themePackage'
// 主进程 fs 实现镜像（CJS；契约与共享 schema 一致）
const loader = require('../../electron/services/theme-package-loader')
const loadThemePackage = loader.loadThemePackage
import { createTempDir, type TempDir } from './helpers'

/** 最小 1×1 PNG */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

/** 500×300 PNG（用 IHDR 手写合法头：签名 + IHDR + 宽高） */
function makePng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(8 + 8 + 13 + 4)
  // 签名
  buf.writeUInt8(0x89, 0); buf.writeUInt8(0x50, 1); buf.writeUInt8(0x4e, 2)
  buf.writeUInt8(0x47, 3); buf.writeUInt8(0x0d, 4); buf.writeUInt8(0x0a, 5)
  buf.writeUInt8(0x1a, 6); buf.writeUInt8(0x0a, 7)
  // IHDR 长度 + 类型
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12)
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  // bit depth / color type / compression / filter / interlace
  buf.writeUInt8(8, 24); buf.writeUInt8(6, 25); buf.writeUInt8(0, 26)
  buf.writeUInt8(0, 27); buf.writeUInt8(0, 28)
  // CRC（简单填充，尺寸解析不校验 CRC）
  buf.writeUInt32BE(0, 29)
  return buf
}

const symlinkAvailable = (() => {
  const dir = path.join(os.tmpdir(), `grm-symlink-probe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
  try {
    fs.mkdirSync(dir, { recursive: true })
    const a = path.join(dir, 'a')
    fs.writeFileSync(a, 'x')
    fs.symlinkSync(a, path.join(dir, 'b'))
    return true
  } catch {
    return false
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* 忽略 */ }
  }
})()

/** Windows junction 是否可用（mklink /J 无需管理员；失败则 skip） */
const junctionAvailable = (() => {
  if (process.platform !== 'win32') return false
  const dir = path.join(os.tmpdir(), `grm-junction-probe-${Date.now()}`)
  const target = path.join(os.tmpdir(), `grm-junction-target-${Date.now()}`)
  try {
    fs.mkdirSync(dir); fs.mkdirSync(target)
    execFileSync('cmd.exe', ['/c', 'mklink', '/J', dir, target], { stdio: 'pipe' })
    return true
  } catch {
    return false
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* 忽略 */ }
    try { fs.rmSync(target, { recursive: true, force: true }) } catch { /* 忽略 */ }
  }
})()

let tmp: TempDir
let themesRoot: string
let themeDir: string

function writeTheme(manifest: unknown, extraFiles: Array<[string, Buffer]> = []) {
  tmp.writeFile(`SaveData/Themes/mytheme/theme.json`, JSON.stringify(manifest))
  for (const [rel, content] of extraFiles) {
    tmp.writeFile(`SaveData/Themes/mytheme/${rel}`, content)
  }
}

/** 合法完整主题 */
function validManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'mytheme',
    name: 'My Theme',
    base: 'light',
    colors: { primary: '#2563EB', accent: '--color-accent' },
    radius: 'medium',
    shadow: 'normal',
    density: 'comfortable',
    fontScale: 1,
    background: { source: 'theme', path: 'bg.png', fit: 'cover', blur: 4, overlayOpacity: 0.4 },
    iconPack: 'default',
    covers: { game: 'cover-game.png' },
    ...overrides,
  }
}

beforeEach(() => {
  tmp = createTempDir()
  themesRoot = tmp.mkdir('SaveData/Themes')
  themeDir = tmp.mkdir('SaveData/Themes/mytheme')
  tmp.writeFile('SaveData/Themes/mytheme/bg.png', PNG_1X1)
  tmp.writeFile('SaveData/Themes/mytheme/cover-game.png', PNG_1X1)
  writeTheme(validManifest())
})

afterEach(() => {
  tmp.cleanup()
})

function loadMyTheme(): ReturnType<typeof loadThemePackage> {
  return loadThemePackage(themeDir, { themesRoot })
}

describe('§10.6-1 realpath 包含精确算法', () => {
  it('candidate === root || startsWith(root + sep)；Windows 大小写/分隔符一致化', () => {
    expect(isWithinRoot('C:/Data/Themes/mytheme', 'C:/Data/Themes')).toBe(true)
    expect(isWithinRoot('C:\\DATA\\THEMES\\MYTHEME', 'c:/data/themes')).toBe(true)
    expect(isWithinRoot('C:/Data/Themes', 'C:/Data/Themes')).toBe(true)
    expect(normalizePathForCompare('C:\\Data\\Themes\\My') === normalizePathForCompare('c:/data/themes/my')).toBe(true)
  })

  it('相似前缀拒绝：Themes-evil、Themes.bak、Themes2 均不通过', () => {
    expect(isWithinRoot('C:/Data/Themes-evil', 'C:/Data/Themes')).toBe(false)
    expect(isWithinRoot('C:/Data/Themes.bak', 'C:/Data/Themes')).toBe(false)
    expect(isWithinRoot('C:/Data/Themes2', 'C:/Data/Themes')).toBe(false)
    expect(isWithinRoot('C:/Data/ThemesExtra/mytheme', 'C:/Data/Themes')).toBe(false)
  })

  it('真实目录：Themes 内的主题可加载；Themes-evil 相似前缀目录被拒', () => {
    // Themes-evil 是 themesRoot 的兄弟目录（相似前缀），主题加载器必须拒绝
    tmp.mkdir('SaveData/Themes-evil/mytheme')
    tmp.writeFile('SaveData/Themes-evil/mytheme/theme.json', JSON.stringify(validManifest({ id: 'mytheme' })))
    tmp.writeFile('SaveData/Themes-evil/mytheme/bg.png', PNG_1X1)
    const loaded = loadThemePackage(path.join(tmp.path, 'SaveData', 'Themes-evil', 'mytheme'), { themesRoot })
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.unsafe')
  })
})

describe('§10.6-2/12 路径穿越与 URL 注入', () => {
  it('.. 路径穿越拒绝（纯函数）', () => {
    expect(isSafeThemeRelativePath('../evil.png')).toBe(false)
    expect(isSafeThemeRelativePath('sub/../../evil.png')).toBe(false)
    expect(isSafeThemeRelativePath('a/../b.png')).toBe(false)
    expect(isSafeThemeRelativePath('bg.png')).toBe(true)
    expect(isSafeThemeRelativePath('covers/x.webp')).toBe(true)
  })

  it('绝对 manifest 路径拒绝', () => {
    expect(isSafeThemeRelativePath('C:\\evil\\bg.png')).toBe(false)
    expect(isSafeThemeRelativePath('/etc/passwd.png')).toBe(false)
  })

  it('URL 注入拒绝（https:/data:/javascript:/file:）', () => {
    for (const u of [
      'https://evil.com/bg.png', 'http://evil.com/bg.png',
      'data:image/png;base64,AAAA', 'javascript:alert(1)',
      'file:///etc/bg.png', 'ftp://evil.com/x.png',
    ]) {
      expect(isUrlOrProtocol(u)).toBe(true)
      expect(isSafeThemeRelativePath(u)).toBe(false)
    }
  })

  it('manifest 含 URL 路径 → 校验失败', () => {
    const r = validateManifest(validManifest({ background: { source: 'theme', path: 'https://evil.com/bg.png' } }))
    expect(r.ok).toBe(false)
  })
})

describe('§10.6-4 themeId 安全正则', () => {
  it('合法 id', () => {
    for (const id of ['a', 'theme1', 'my-theme', 'my_theme', 'a'.repeat(64)]) {
      expect(isValidThemeIdSyntax(id)).toBe(true)
    }
  })
  it('非法 id', () => {
    for (const id of ['', '-lead', '_lead', 'has space', 'a/b', 'a.b', 'x'.repeat(65), '中文', 'a#b']) {
      expect(isValidThemeIdSyntax(id)).toBe(false)
    }
  })
  it('产品保留 ID light 被拒绝，但自定义主题仍可声明 base=light', () => {
    expect(validateManifest(validManifest({ id: 'light' })).ok).toBe(false)
    const customLightBase = validateManifest(validManifest({ id: 'custom-light-base', base: 'light' }))
    expect(customLightBase.ok).toBe(true)
  })
  it('主进程加载器拒绝 light 包 ID，仍加载 base=light 的合法自定义包', () => {
    const lightDir = tmp.mkdir('SaveData/Themes/light')
    tmp.writeFile('SaveData/Themes/light/theme.json', JSON.stringify(validManifest({ id: 'light' })))
    tmp.writeFile('SaveData/Themes/light/bg.png', PNG_1X1)
    tmp.writeFile('SaveData/Themes/light/cover-game.png', PNG_1X1)

    const retired = loadThemePackage(lightDir, { themesRoot })
    const allowed = loadMyTheme()
    expect(retired.ok).toBe(false)
    if (retired.ok === false) expect(retired.error).toBe('theme.invalid')
    expect(allowed.ok).toBe(true)
    if (allowed.ok) expect(allowed.theme.base).toBe('light')
  })
  it('目录枚举不返回 light 包 ID，也不影响其他合法主题', () => {
    tmp.mkdir('SaveData/Themes/light')
    tmp.writeFile('SaveData/Themes/light/theme.json', JSON.stringify({ id: 'light', name: 'Retired', base: 'light' }))

    const result = loader.listThemePackages({ themesRoot })
    expect(result.ok).toBe(true)
    if (result.ok) {
      const ids = result.themes.map((theme: { id: string }) => theme.id)
      expect(ids).toContain('mytheme')
      expect(ids).not.toContain('light')
    }
  })
  it('目录名与 id 不一致 → 主题无效', () => {
    writeTheme(validManifest({ id: 'other-id' }))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.invalid')
  })
  it('目录名不合规 → 主题无效', () => {
    tmp.mkdir('SaveData/Themes/bad dir!')
    tmp.writeFile('SaveData/Themes/bad dir!/theme.json', JSON.stringify(validManifest({ id: 'bad dir!' })))
    const loaded = loadThemePackage(path.join(themesRoot, 'bad dir!'), { themesRoot })
    expect(loaded.ok).toBe(false)
  })
})

describe('§10.6-5/6 manifest 严格 schema：未知字段拒绝', () => {
  it.each([
    ['evilField', {}],
    ['script', {}],
    ['__proto__', {}],
    ['constructor', {}],
    ['styles', {}],
  ])('未知字段 %s → 校验失败（拒绝而非忽略）', (field) => {
    const r = validateManifest(validManifest({ [field]: 'x' }))
    expect(r.ok).toBe(false)
  })

  it('背景未知字段拒绝', () => {
    const r = validateManifest(validManifest({ background: { source: 'theme', path: 'bg.png', evil: 1 } }))
    expect(r.ok).toBe(false)
  })

  it('background.source 非 theme → 拒绝（manifest 内禁止 user/none）', () => {
    expect(validateManifest(validManifest({ background: { source: 'user', path: 'C:\\x\\bg.png' } })).ok).toBe(false)
    expect(validateManifest(validManifest({ background: { source: 'none', path: '' } })).ok).toBe(false)
  })

  it('类型错误拒绝：name 非字符串 / base 非法 / id 缺失', () => {
    expect(validateManifest(validManifest({ name: 42 })).ok).toBe(false)
    expect(validateManifest(validManifest({ base: 'sepia' })).ok).toBe(false)
    const noId = validManifest(); delete noId.id
    expect(validateManifest(noId).ok).toBe(false)
  })
})

describe('§10.6-7/8/9/10 大小与数量上限', () => {
  it('单文件 > 5MB → theme.tooLarge', () => {
    tmp.writeFile('SaveData/Themes/mytheme/big.png', Buffer.alloc(MAX_THEME_FILE_SIZE + 1))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.tooLarge')
  })

  it('文件数量 > 200 → theme.tooLarge', () => {
    for (let i = 0; i <= MAX_THEME_FILE_COUNT; i++) {
      tmp.writeFile(`SaveData/Themes/mytheme/f${i}.png`, PNG_1X1)
    }
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.tooLarge')
  })

  it('总大小 > 50MB → theme.tooLarge', () => {
    // 2 个文件：manifest 引用文件保持有效，其余文件撑总量
    const perFile = Math.floor(MAX_THEME_TOTAL_SIZE / 2) + 1 // 每个 > 25MB
    tmp.writeFile('SaveData/Themes/mytheme/a.png', Buffer.alloc(perFile))
    tmp.writeFile('SaveData/Themes/mytheme/b.png', Buffer.alloc(perFile))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.tooLarge')
  })

  it('图片像素 > 4096×4096 → 引用图回退（主题仍加载）', () => {
    // 引用图超像素：标记 oversizedRefs，主题仍可加载（§10.6-10）
    writeTheme(validManifest(), [['bg.png', makePng(5000, 100)]])
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(true)
    if (loaded.ok) {
      expect(loaded.theme.oversizedRefs).toContain('background')
    }
  })

  it('像素上限常量 = 4096；尺寸解析正确', () => {
    expect(MAX_IMAGE_DIMENSION).toBe(4096)
    expect(parseImageSizeFromBuffer(makePng(500, 300))).toEqual({ width: 500, height: 300 })
    expect(parseImageSizeFromBuffer(makePng(4096, 4096))).toEqual({ width: 4096, height: 4096 })
    expect(parseImageSizeFromBuffer(PNG_1X1)).toEqual({ width: 1, height: 1 })
  })
})

describe('§10.6-11 只允许安全位图；§10.6-16 用户主题 SVG 一律拒绝', () => {
  it('非法格式（.gif / .bmp / .txt 等非 PNG/WebP/JPEG）→ 主题无效', () => {
    tmp.writeFile('SaveData/Themes/mytheme/evil.gif', Buffer.from('GIF89a'))
    expect(loadMyTheme().ok).toBe(false)
  })

  it('manifest 引用非法格式背景 → 校验失败', () => {
    const r = validateManifest(validManifest({ background: { source: 'theme', path: 'bg.gif' } }))
    expect(r.ok).toBe(false)
  })

  it('主题内 SVG 一律拒绝（用户主题不渲染任何 SVG）', () => {
    tmp.writeFile('SaveData/Themes/mytheme/icon.svg', Buffer.from('<svg onload="alert(1)"></svg>'))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.invalid')
  })

  it('manifest 引用 .svg 背景 → 校验失败', () => {
    const r = validateManifest(validManifest({ background: { source: 'theme', path: 'bg.svg' } }))
    expect(r.ok).toBe(false)
  })
})

describe('§10.6-13 CSS/HTML/JS 注入字符串拒绝', () => {
  it.each([
    ['<script>alert(1)</script>', '<'],
    ['</script>', '<'],
    ['<img src=x onerror=alert(1)>', '<'],
    ['{color: red}', '{'],
    ['(function(){alert(1)})()', '('],
  ])('%s → isUnsafeValueString=true', (value) => {
    expect(isUnsafeValueString(value)).toBe(true)
  })

  it('manifest colors 含注入字符串 → 校验失败', () => {
    const r = validateManifest(validManifest({ colors: { primary: '<script>alert(1)</script>' } }))
    expect(r.ok).toBe(false)
  })
})

describe('§10.6-14 非法颜色', () => {
  it.each(['red', '#12', '#123456789', 'rgb(1,2,3)', 'url(evil.png)', ''])('非法颜色 %s', (color) => {
    expect(isValidThemeColor(color)).toBe(false)
  })
  it('合法颜色：hex（设计正则 ^#[0-9a-fA-F]{3,8}$）与预定义语义键', () => {
    expect(isValidThemeColor('#fff')).toBe(true)
    expect(isValidThemeColor('#FF0000')).toBe(true)
    expect(isValidThemeColor('#12345678')).toBe(true)
    expect(isValidThemeColor('#12345')).toBe(true) // 设计正则允许 3–8 位 hex
    expect(isValidThemeColor('--color-primary')).toBe(true)
  })
  it('colors 键不在白名单 → 拒绝', () => {
    const r = validateManifest(validManifest({ colors: { evilKey: '#fff' } }))
    expect(r.ok).toBe(false)
  })
})

describe('§10.6-15 数值钳制', () => {
  it('fontScale 越界 → 钳制到 [0.875, 1.25]', () => {
    const hi = validateManifest(validManifest({ fontScale: 2.5 }))
    expect(hi.ok).toBe(true)
    if (hi.ok) expect(hi.manifest.fontScale).toBe(1.25)
    const lo = validateManifest(validManifest({ fontScale: 0.1 }))
    if (lo.ok) expect(lo.manifest.fontScale).toBe(0.875)
  })
  it('blur 越界 → 钳制到 [0,20]；overlayOpacity 越界 → [0,0.9]', () => {
    const r = validateManifest(validManifest({ background: { source: 'theme', path: 'bg.png', blur: 99, overlayOpacity: 2 } }))
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.manifest.background?.blur).toBe(20)
      expect(r.manifest.background?.overlayOpacity).toBeCloseTo(0.9)
    }
  })
  it('非数值 → 拒绝', () => {
    expect(validateManifest(validManifest({ fontScale: 'big' })).ok).toBe(false)
    expect(validateManifest(validManifest({ background: { source: 'theme', path: 'bg.png', blur: 'x' } })).ok).toBe(false)
  })
  it('枚举越界 → 拒绝', () => {
    expect(validateManifest(validManifest({ radius: 'square' })).ok).toBe(false)
    expect(validateManifest(validManifest({ shadow: 'glow' })).ok).toBe(false)
    expect(validateManifest(validManifest({ density: 'huge' })).ok).toBe(false)
    expect(validateManifest(validManifest({ background: { source: 'theme', path: 'bg.png', fit: 'tile' } })).ok).toBe(false)
  })
})

describe('§10.6-17 iconPack 只允许内置白名单', () => {
  it('白名单外 iconPack → 拒绝；default → 通过', () => {
    expect(BUILTIN_ICON_PACK_IDS).toContain('default')
    expect(validateManifest(validManifest({ iconPack: 'evil-pack' })).ok).toBe(false)
    expect(validateManifest(validManifest({ iconPack: 'default' })).ok).toBe(true)
  })
})

describe('§10.6-3 symlink / junction 逃逸拒绝', () => {
  it.skipIf(!symlinkAvailable)('主题目录内 symlink（指向根外）→ theme.unsafe', () => {
    const outside = tmp.writeFile('outside.png', PNG_1X1)
    fs.symlinkSync(outside, path.join(themeDir, 'evil-link.png'))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.unsafe')
  })

  it.skipIf(!symlinkAvailable)('manifest 引用 symlink 文件 → theme.unsafe', () => {
    const outside = tmp.writeFile('outside.png', PNG_1X1)
    // Replace the regular image created by beforeEach with the escaping symlink.
    fs.unlinkSync(path.join(themeDir, 'bg.png'))
    fs.symlinkSync(outside, path.join(themeDir, 'bg.png'))
    // 重写 manifest 引用 bg.png（原本是合法文件，现在被替换为 symlink）
    writeTheme(validManifest())
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.unsafe')
  })

  it.skipIf(!junctionAvailable)('Windows junction 逃逸 → theme.unsafe（权限不足时明确 skip）', () => {
    const outside = tmp.mkdir('outside-dir')
    const junctionPath = path.join(themeDir, 'junction-escape')
    execFileSync('cmd.exe', ['/c', 'mklink', '/J', junctionPath, outside], { stdio: 'pipe' })
    // junction 目录内含图片 → 扫描器必须拒绝（reparse point）
    fs.writeFileSync(path.join(junctionPath, 'evil.png'), PNG_1X1)
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.unsafe')
  })
})

describe('§10.6-14/18/19 损坏回退与错误码脱敏', () => {
  it('损坏主题（JSON 解析失败 / schema 失败）→ 公开错误码', () => {
    tmp.writeFile('SaveData/Themes/mytheme/theme.json', '{ broken json')
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.invalid')
  })

  it('缺失主题目录 → theme.missing', () => {
    const loaded = loadThemePackage(path.join(themesRoot, 'ghost'), { themesRoot })
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.missing')
  })

  it('全部公开错误码为固定枚举，不暴露路径/堆栈', () => {
    expect(THEME_PUBLIC_ERROR_CODES).toEqual(['theme.invalid', 'theme.missing', 'theme.tooLarge', 'theme.unsafe'])
    const badCases: Array<() => ReturnType<typeof loadMyTheme>> = [
      () => loadMyTheme(),
    ]
    // 制造错误并断言错误值 ∈ 公开枚举
    tmp.writeFile('SaveData/Themes/mytheme/theme.json', '{bad')
    const invalid = loadMyTheme()
    if (invalid.ok === false) {
      expect(THEME_PUBLIC_ERROR_CODES).toContain(invalid.error)
      expect(String(invalid.error)).not.toMatch(/[\\/]/) // 不暴露路径
      expect(String(invalid.error)).not.toMatch(/Error|at /i) // 不暴露堆栈
    }
    expect(badCases).toHaveLength(1)
  })

  it('sanitizeThemeError：任意异常 → 脱敏公开枚举', () => {
    expect(sanitizeThemeError('theme.tooLarge')).toBe('theme.tooLarge')
    expect(sanitizeThemeError(new Error('EACCES: permission denied /some/real/path'))).toBe('theme.invalid')
    expect(sanitizeThemeError('garbage')).toBe('theme.invalid')
  })

  it('损坏主题 → appearance 回退 auto（模型层；§10.2-4 不白屏）', async () => {
    const { normalizeAppearance } = await import('../models/appearance')
    // 无效 themeId（含损坏主题包的 id 不存在于内置集）→ 回退 auto
    const normalized = normalizeAppearance({ themeId: 'corrupted-theme-id' }, {})
    expect(normalized.themeId).toBe('auto')
  })
})

describe('fail-closed：缺少测试根/主题根', () => {
  it('loadThemePackage 缺少 themesRoot → 抛错（禁止回退真实 SaveData）', () => {
    expect(() => loadThemePackage(themeDir, { themesRoot: '' } as any)).toThrow()
    expect(() => loadThemePackage(themeDir, { themesRoot: null as any })).toThrow()
  })
})

describe('§10.6-2/12 精确路径段规则（修复版）', () => {
  it('按路径段精确拒绝 "." 与 ".."，不误拒合法文件名', () => {
    // 拒绝：整段 '.' 或 '..'
    expect(isSafeThemeRelativePath('../evil.png')).toBe(false)
    expect(isSafeThemeRelativePath('a/../b.png')).toBe(false)
    expect(isSafeThemeRelativePath('a/./b.png')).toBe(false)
    expect(isSafeThemeRelativePath('./bg.png')).toBe(false)
    expect(isSafeThemeRelativePath('sub/../../evil.png')).toBe(false)
    // 合法文件名（单段内含点号）：不得误拒
    expect(isSafeThemeRelativePath('image..backup.png')).toBe(true)
    expect(isSafeThemeRelativePath('my.v1.bg.png')).toBe(true)
    expect(isSafeThemeRelativePath('covers/x.1.webp')).toBe(true)
  })

  it('共享 schema 与主进程加载器对精确路径段规则判定一致', () => {
    const schema = isSafeThemeRelativePath
    const main = loader.isSafeThemeRelativePath
    for (const p of ['../evil.png', 'a/../b.png', 'a/./b.png', './bg.png', 'image..backup.png', 'my.v1.bg.png', 'covers/x.webp', 'bg.png']) {
      expect(main(p)).toBe(schema(p))
    }
  })
})

describe('§10.6-10 图片头解析（JPEG SOF 可位于 64 bytes 之后）', () => {
  /** 构造 SOF 位于 offset 之后的 JPEG：先放大段 APPn（EXIF 风格）再放 SOF0 */
  function makeJpegWithLateSof(sofOffset: number, width: number, height: number): Buffer {
    const buf = Buffer.alloc(sofOffset + 32)
    buf[0] = 0xff; buf[1] = 0xd8 // SOI
    let pos = 2
    while (pos < sofOffset) {
      // APP1 段：单段长度不超过 65533（2 字节长度字段上限），超出分多段
      const segLen = Math.min(65533, sofOffset - pos - 2)
      const end = pos + 2 + segLen
      buf[pos] = 0xff; buf[pos + 1] = 0xe1 // APP1
      buf.writeUInt16BE(segLen, pos + 2) // 段长（计数含自身 2 字节）
      buf.write('Exif\0\0', pos + 4) // EXIF 前缀
      pos = end
    }
    // SOF0
    buf[pos] = 0xff; buf[pos + 1] = 0xc0
    buf.writeUInt16BE(17, pos + 2) // 段长（含 2 字节长度）
    buf[pos + 4] = 8 // 精度
    buf.writeUInt16BE(height, pos + 5)
    buf.writeUInt16BE(width, pos + 7)
    return buf
  }

  it('SOF 位于 64 bytes 之后（如 5KB EXIF）也能正确解析', () => {
    const jpeg = makeJpegWithLateSof(5120, 320, 240)
    const size = parseImageSizeFromBuffer(jpeg)
    expect(size).toEqual({ width: 320, height: 240 })
    // 主进程加载器读取上限内的 JPEG 同样解析
    const sizeMain = loader.parseImageSizeFromBuffer(jpeg)
    expect(sizeMain).toEqual({ width: 320, height: 240 })
  })

  it('SOF 位于 64 bytes 之后的真实文件（经主进程读取器）', () => {
    const jpeg = makeJpegWithLateSof(2000, 1280, 720)
    const filePath = tmp.writeFile('SaveData/Themes/mytheme/late.jpg', jpeg)
    // 直接引用为背景 → 签名/尺寸校验通过
    writeTheme(validManifest({ background: { source: 'theme', path: 'late.jpg' } }))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(true)
    if (loaded.ok) {
      expect(loaded.theme.background?.path).toBe('late.jpg')
    }
    // 清理：恢复默认主题文件供后续用例
    fs.rmSync(filePath, { force: true })
    writeTheme(validManifest())
  })

  it('读取量有安全上限（MAX_IMAGE_HEADER_READ = 256KB）', () => {
    expect(MAX_IMAGE_HEADER_READ).toBe(256 * 1024)
    // 真实文件：SOF 位于 256KB 之后 → 主进程读取器只读前 256KB → 引用图校验失败
    const jpeg = makeJpegWithLateSof(MAX_IMAGE_HEADER_READ + 1000, 100, 100)
    const filePath = tmp.writeFile('SaveData/Themes/mytheme/late2.jpg', jpeg)
    writeTheme(validManifest({ background: { source: 'theme', path: 'late2.jpg' } }))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.invalid')
    fs.rmSync(filePath, { force: true })
    writeTheme(validManifest())
  })
})

describe('§10.6-5/7/8/9 manifest 计入文件/总量限制', () => {
  it('theme.json 计入总大小限制', () => {
    // theme.json 撑到 >50MB（manifest 本身超限 → tooLarge）
    const bigManifest = JSON.stringify(validManifest({ name: 'x'.repeat(10) }))
    tmp.writeFile('SaveData/Themes/mytheme/theme.json', Buffer.concat([
      Buffer.from(bigManifest),
      Buffer.alloc(MAX_THEME_TOTAL_SIZE - bigManifest.length + 1),
    ]))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.tooLarge')
  })

  it('theme.json 单文件超 5MB → tooLarge', () => {
    tmp.writeFile('SaveData/Themes/mytheme/theme.json', Buffer.alloc(MAX_THEME_FILE_SIZE + 1))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.tooLarge')
  })
})

describe('§10.6-11 引用图片三重验证：扩展名 + 文件签名 + 像素', () => {
  it('扩展名合法但内容不是位图（无文件签名）→ 引用图校验失败 → theme.invalid', () => {
    tmp.writeFile('SaveData/Themes/mytheme/bg.png', Buffer.from('not an image at all'))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.invalid')
  })

  it('扩展名合法但签名是其它格式（PNG 头伪装成 .webp）→ theme.invalid', () => {
    // PNG 签名内容存为 .webp：签名与扩展名不符（按签名解析失败 → 拒绝）
    tmp.writeFile('SaveData/Themes/mytheme/bg.webp', PNG_1X1)
    writeTheme(validManifest({ background: { source: 'theme', path: 'bg.webp' } }))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.invalid')
  })

  it('非引用文件签名无效不影响主题加载（仅引用图硬校验）', () => {
    tmp.writeFile('SaveData/Themes/mytheme/decoration.png', Buffer.from('random bytes'))
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(true)
  })
})

describe('完整主题加载', () => {
  it('合法主题 → ok，字段完整', () => {
    const loaded = loadMyTheme()
    expect(loaded.ok).toBe(true)
    if (loaded.ok) {
      expect(loaded.theme.id).toBe('mytheme')
      expect(loaded.theme.name).toBe('My Theme')
      expect(loaded.theme.base).toBe('light')
      expect(loaded.theme.colors?.primary).toBe('#2563EB')
      expect(loaded.theme.iconPack).toBe('default')
      expect(loaded.theme.covers?.game).toBe('cover-game.png')
      expect(loaded.theme.background?.source).toBe('theme')
      expect(loaded.theme.fileCount).toBe(3) // theme.json + bg.png + cover-game.png（manifest 计入限制）
      expect(isWithinRoot(loaded.theme.background!.resolvedPath!, themesRoot)).toBe(true)
    }
  })
})
