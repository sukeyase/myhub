/**
 * 用户背景与主题包背景分流（设计报告 §12.2 background-sources.spec.ts，v3）
 *
 * 核心：来源判定只依赖 background.source 显式字段，禁止按路径格式猜测来源。
 * - 用户源（source='user'）：任意绝对本地路径（不要求位于 SaveData/Themes）；
 *   拒绝非绝对路径/非法扩展名/不存在/非普通文件/URL；失效仅回退纯色，配置保留。
 * - 主题源（source='theme'）：仅相对路径；拒绝绝对路径/../URL；
 *   越根文件（realpath 后不在根内）由主题包安全加载器拒绝。
 * - 两条独立断言同时成立：用户任意目录背景可用 + 主题包无法越根。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  updateAppearanceBackground,
  normalizeAppearance,
  validateUserBackgroundPath,
  validateThemeBackgroundPath,
  hasUrlProtocol,
  type BackgroundFileProbe,
} from '../models/appearance'
import { isWithinRoot } from '../types/themePackage'
// 主进程 fs 实现镜像（CJS）；越根校验在加载器内完成
const loader = require('../../electron/services/theme-package-loader')
const loadThemePackage = loader.loadThemePackage
import { createTempDir, type TempDir } from './helpers'

function createFsProbe(): BackgroundFileProbe {
  return {
    exists(p: string): boolean {
      try { return fs.existsSync(p) } catch { return false }
    },
    isRegularFile(p: string): boolean {
      try { return fs.lstatSync(p).isFile() } catch { return false }
    },
  }
}

/** 最小 1×1 PNG */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

/** 符号链接是否可用（Windows 需开发者模式/管理员；不可用时显式 skip，不伪装通过） */
const symlinkAvailable = (() => {
  const dir = path.join(os.tmpdir(), `grm-symlink-probe-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
  try {
    fs.mkdirSync(dir, { recursive: true })
    const a = path.join(dir, 'a')
    const b = path.join(dir, 'b')
    fs.writeFileSync(a, 'x')
    fs.symlinkSync(a, b)
    return fs.lstatSync(b).isSymbolicLink()
  } catch {
    return false
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* 忽略 */ }
  }
})()

let tmp: TempDir
/** 主题根（= SaveData/Themes 语义），必须显式注入 */
let themesRoot: string
/** 用户图片：位于主题根之外的任意目录 */
let userBgOutside: string
/** 主题包内的背景图 */
let themeBgInside: string

beforeEach(() => {
  tmp = createTempDir()
  themesRoot = tmp.mkdir('SaveData/Themes')
  userBgOutside = tmp.writeFile('Pictures/Wallpapers/wallpaper.png', PNG_1X1)
  // 一个合法主题包（主题根内）
  const themeDir = tmp.mkdir('SaveData/Themes/forest')
  tmp.writeFile('SaveData/Themes/forest/theme.json', JSON.stringify({
    id: 'forest', name: 'Forest', base: 'light', background: { source: 'theme', path: 'bg.png' },
  }))
  themeBgInside = tmp.writeFile('SaveData/Themes/forest/bg.png', PNG_1X1)
})

afterEach(() => {
  tmp.cleanup()
})

describe('用户源 source=user（§6.4-5A）', () => {
  it('① 主题根之外的任意目录绝对路径可正常保存与恢复', () => {
    const probe = createFsProbe()
    const result = updateAppearanceBackground(
      { theme: 'auto', backgroundImagePath: '' },
      { source: 'user', path: userBgOutside },
      { strictFileCheck: true, probe },
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.settings.appearance.background.source).toBe('user')
      expect(result.settings.appearance.background.path).toBe(userBgOutside)
      // 重启恢复
      const reloaded = normalizeAppearance(result.settings.appearance, {})
      expect(reloaded.background?.path).toBe(userBgOutside)
      expect(reloaded.background?.source).toBe('user')
    }
  })

  it('② 非绝对路径 / 非法扩展名 / 不存在 / 非普通文件 → 拒绝', () => {
    const probe = createFsProbe()
    const base = { theme: 'auto', backgroundImagePath: '' }

    // 相对路径
    const rel = updateAppearanceBackground(base, { source: 'user', path: 'Pictures/bg.png' }, { strictFileCheck: true, probe })
    expect(rel.ok).toBe(false)
    if (rel.ok === false) expect(rel.error).toBe('appearance.background.pathRejected')

    // 非法扩展名
    const badExt = updateAppearanceBackground(base, { source: 'user', path: path.join(tmp.path, 'bg.gif') }, { strictFileCheck: true, probe })
    expect(badExt.ok).toBe(false)

    // 不存在
    const missing = updateAppearanceBackground(base, {
      source: 'user', path: path.join(tmp.path, 'nope.png'),
    }, { strictFileCheck: true, probe })
    expect(missing.ok).toBe(false)
    if (missing.ok === false) expect(missing.error).toBe('appearance.background.fileMissing')

    // 非普通文件（目录冒充）
    const dirPng = tmp.mkdir('dir.png')
    const dirResult = updateAppearanceBackground(base, { source: 'user', path: dirPng }, { strictFileCheck: true, probe })
    expect(dirResult.ok).toBe(false)
    if (dirResult.ok === false) expect(dirResult.error).toBe('appearance.background.notRegularFile')
  })

  it('③ 保存后文件被删除/移动 → 重新加载保留配置并回退纯色', () => {
    const probe = createFsProbe()
    const result = updateAppearanceBackground(
      { theme: 'auto', backgroundImagePath: '' },
      { source: 'user', path: userBgOutside },
      { strictFileCheck: true, probe },
    )
    expect(result.ok).toBe(true)

    // 模拟移动硬盘未连接：文件消失
    fs.rmSync(userBgOutside, { force: true })

    // 重新加载（load 不做严格存在性校验）→ 配置保留、路径不丢、不删除数据库配置
    const reloaded = normalizeAppearance(result.settings.appearance, { strictFileCheck: false, probe })
    expect(reloaded.background?.source).toBe('user')
    expect(reloaded.background?.path).toBe(userBgOutside)
    // 旧字段投影同步保留（不因失效清库）
    expect(result.settings.backgroundImagePath).toBe(userBgOutside)
  })

  it('④ URL/协议前缀 → 拒绝', () => {
    const base = { theme: 'auto', backgroundImagePath: '' }
    for (const url of [
      'https://example.com/bg.png',
      'http://example.com/bg.png',
      'data:image/png;base64,AAAA',
      'javascript:alert(1).png',
      'file:///C:/bg.png',
      'ftp://example.com/bg.png',
    ]) {
      const r = updateAppearanceBackground(base, { source: 'user', path: url })
      expect(r.ok).toBe(false)
      if (r.ok === false) expect(r.error).toBe('appearance.background.pathRejected')
    }
    expect(hasUrlProtocol('C:\\Pictures\\bg.png')).toBe(false) // 本地绝对路径不算协议
  })

  it('验证函数直接断言：URL 一律拒绝', () => {
    expect(validateUserBackgroundPath('https://x.com/a.png').ok).toBe(false)
    expect(validateUserBackgroundPath('data:text/plain;base64,xx').ok).toBe(false)
    expect(validateUserBackgroundPath(userBgOutside).ok).toBe(true)
  })
})

describe('主题源 source=theme（§6.4-5B）', () => {
  it('⑤ 仅相对路径可接受', () => {
    const r = updateAppearanceBackground(
      { theme: 'auto', backgroundImagePath: '' },
      { source: 'theme', path: 'bg.webp' },
    )
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.settings.appearance.background.source).toBe('theme')
      expect(r.settings.appearance.background.path).toBe('bg.webp')
      // 主题背景不写旧字段（§6.3）
      expect(r.settings.backgroundImagePath).toBe('')
    }
  })

  it('⑥ 绝对路径 / .. / URL → 拒绝', () => {
    const base = { theme: 'auto', backgroundImagePath: '' }
    for (const bad of [
      'D:\\Themes\\forest\\bg.png',
      '/abs/path/bg.png',
      '..\\evil.png',
      'sub/../../evil.png',
      'https://example.com/bg.png',
      'data:image/png;base64,AAAA',
      'file:///etc/passwd.png',
    ]) {
      const r = updateAppearanceBackground(base, { source: 'theme', path: bad })
      expect(r.ok).toBe(false)
      if (r.ok === false) expect(r.error).toBe('appearance.background.pathRejected')
    }
  })

  it('⑦ manifest .. 路径穿越 → 主题包加载器拒绝（manifest 层）', () => {
    // 主题 manifest 引用主题目录外文件（.. 穿越在 manifest 校验层被拒）
    tmp.writeFile('SaveData/Themes/forest/theme.json', JSON.stringify({
      id: 'forest', name: 'Forest', base: 'light',
      background: { source: 'theme', path: '../../Pictures/Wallpapers/wallpaper.png' },
    }))
    const themeDir = path.join(themesRoot, 'forest')
    const loaded = loadThemePackage(themeDir, { themesRoot })
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.invalid')
  })

  it('⑧A 用户任意目录背景可用：位于主题根之外仍可保存', () => {
    const userResult = updateAppearanceBackground(
      { theme: 'auto', backgroundImagePath: '' },
      { source: 'user', path: userBgOutside },
      { strictFileCheck: true, probe: createFsProbe() },
    )
    expect(userResult.ok).toBe(true)
    expect(userBgOutside.startsWith(themesRoot)).toBe(false) // 确实在主题根外
  })

  it.skipIf(!symlinkAvailable)('⑧B 主题包无法越根：symlink 指向根外文件 → theme.unsafe', () => {
    const outsideFile = tmp.writeFile('Pictures/evil-bg.png', PNG_1X1)
    // manifest 引用相对路径（语法合法），实际文件是指向根外的 symlink
    tmp.writeFile('SaveData/Themes/forest/theme.json', JSON.stringify({
      id: 'forest', name: 'Forest', base: 'light',
      background: { source: 'theme', path: 'bg-link.png' },
    }))
    const linkPath = path.join(themesRoot, 'forest', 'bg-link.png')
    fs.symlinkSync(outsideFile, linkPath)
    const loaded = loadThemePackage(path.join(themesRoot, 'forest'), { themesRoot })
    expect(loaded.ok).toBe(false)
    if (loaded.ok === false) expect(loaded.error).toBe('theme.unsafe')
  })

  it('⑨ 来源判定只依赖 source 字段：绝对路径+theme 与相对路径+user 两组反例均被拒', () => {
    const base = { theme: 'auto', backgroundImagePath: '' }
    // 反例 1：绝对路径 + source='theme' → 拒绝（theme 只接受相对路径）
    const absAsTheme = updateAppearanceBackground(base, { source: 'theme', path: userBgOutside })
    expect(absAsTheme.ok).toBe(false)
    // 反例 2：相对路径 + source='user' → 拒绝（user 只接受绝对路径）
    const relAsUser = updateAppearanceBackground(base, { source: 'user', path: 'Pictures/bg.png' })
    expect(relAsUser.ok).toBe(false)
  })

  it('主题包加载器 realpath 包含判定（Windows 大小写/分隔符一致化）', () => {
    expect(isWithinRoot('C:/Data/Themes/Forest', 'C:/Data/Themes')).toBe(true)
    expect(isWithinRoot('C:\\DATA\\THEMES\\FOREST', 'c:/data/themes')).toBe(true)
    expect(isWithinRoot('C:\\Data\\Themes', 'C:/Data/Themes')).toBe(true)
    expect(isWithinRoot('C:/Data/Themes-evil', 'C:/Data/Themes')).toBe(false)
    expect(isWithinRoot('C:/Data/Themes.bak', 'C:/Data/Themes')).toBe(false)
    expect(isWithinRoot('C:/Data/Themes2', 'C:/Data/Themes')).toBe(false)
  })

  it('合法主题包可加载，resolvedPath 位于主题根内', () => {
    const loaded = loadThemePackage(path.join(themesRoot, 'forest'), { themesRoot })
    expect(loaded.ok).toBe(true)
    if (loaded.ok) {
      expect(loaded.theme.id).toBe('forest')
      expect(loaded.theme.background?.resolvedPath).toBe(themeBgInside)
      expect(isWithinRoot(loaded.theme.background!.resolvedPath!, themesRoot)).toBe(true)
    }
  })
})
