/**
 * iconRegistry 注册表测试（第 21 阶段 Round 2A）
 *
 * 覆盖：
 * - 每个注册键有真实定义（aria/mode/nodes）
 * - 每个注册键存在对应 SVG 文件，且为 24×24 viewBox / currentColor / 无危险内容
 * - legacy Emoji / 资源类型别名 / icon: 前缀 / 中文标签解析
 * - 未知普通字符串、未知 Emoji、null/undefined/空串 → placeholder
 * - 不输出原始未知值
 * - 输入对象/数组不污染注册表；注册表不可被调用方修改
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  ICON_REGISTRY,
  ICON_KEYS,
  resolveIconKey,
  isIconKey,
  getIconDefinition,
  resolveIconSize,
  listIconKeys,
  PLACEHOLDER_ICON_KEY,
  isIconRenderingEnabled,
  setIconRenderingEnabled,
} from '../utils/iconRegistry'

const ICON_DIR = resolve(process.cwd(), 'src/assets/icons')

// 与 filterEmoji 一致的 Emoji/符号码点范围
const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{2764}\u{2702}-\u{27B0}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}]/u

function readSvg(key: string): string {
  return readFileSync(resolve(ICON_DIR, `${key}.svg`), 'utf8')
}

describe('iconRegistry — 注册表完整性', () => {
  it('每个注册键有真实定义（aria / mode / nodes 非空）', () => {
    expect(ICON_KEYS.length).toBeGreaterThanOrEqual(46)
    for (const key of ICON_KEYS) {
      const def = ICON_REGISTRY[key]
      expect(def, `定义缺失: ${key}`).toBeTruthy()
      expect(def.aria, `aria 缺失: ${key}`).toBeTruthy()
      expect(['stroke', 'fill', 'mixed']).toContain(def.mode)
      expect(def.nodes.length, `nodes 为空: ${key}`).toBeGreaterThan(0)
      for (const node of def.nodes) {
        expect(typeof node.tag).toBe('string')
        expect(node.attrs).toBeTruthy()
      }
    }
  })

  it('每个注册键存在对应 SVG 文件', () => {
    for (const key of ICON_KEYS) {
      expect(existsSync(resolve(ICON_DIR, `${key}.svg`)), `缺少 ${key}.svg`).toBe(true)
    }
    // 目录内不应存在多余的 svg 文件（与注册表一一对应）
    const files = readdirSync(ICON_DIR).filter((f) => f.endsWith('.svg'))
    expect(files.length).toBe(ICON_KEYS.length)
  })

  it('SVG 为 24×24 viewBox 且使用 currentColor', () => {
    for (const key of ICON_KEYS) {
      const svg = readSvg(key)
      expect(svg, `${key}.svg 缺少 viewBox`).toMatch(/viewBox="0 0 24 24"/)
      expect(svg, `${key}.svg 缺少 currentColor`).toContain('currentColor')
    }
  })

  it('SVG 不含 script / style / foreignObject / 外部 URL / data URL / 位图 / Emoji', () => {
    for (const key of ICON_KEYS) {
      const svg = readSvg(key)
      expect(svg.toLowerCase(), `${key}.svg 含 script`).not.toContain('<script')
      expect(svg.toLowerCase(), `${key}.svg 含 style`).not.toContain('<style')
      expect(svg, `${key}.svg 含 foreignObject`).not.toContain('foreignObject')
      // xmlns="http://www.w3.org/2000/svg" 是标准命名空间标识，不是外部资源引用；
      // 移除该属性后，任何残留的 http(s):// 均为真实外部 URL 引用
      const withoutXmlns = svg.replace('xmlns="http://www.w3.org/2000/svg"', '')
      expect(withoutXmlns.toLowerCase(), `${key}.svg 含外部 URL`).not.toContain('http://')
      expect(withoutXmlns.toLowerCase(), `${key}.svg 含外部 URL`).not.toContain('https://')
      expect(svg.toLowerCase(), `${key}.svg 含 data URL`).not.toContain('data:')
      expect(svg.toLowerCase(), `${key}.svg 含 base64`).not.toContain('base64')
      expect(svg, `${key}.svg 含位图节点`).not.toContain('<image')
      expect(EMOJI_RE.test(svg), `${key}.svg 含 Emoji`).toBe(false)
    }
  })

  it('placeholder 必须存在且是所有未知值的回退', () => {
    expect(ICON_REGISTRY[PLACEHOLDER_ICON_KEY]).toBeTruthy()
    expect(resolveIconKey('totally-unknown')).toBe(PLACEHOLDER_ICON_KEY)
  })

  it('注册表不可被调用方修改', () => {
    expect(Object.isFrozen(ICON_REGISTRY)).toBe(true)
    const before = Object.keys(ICON_REGISTRY).length
    expect(() => {
      ;(ICON_REGISTRY as Record<string, unknown>)['home'] = { aria: 'x', mode: 'stroke', nodes: [] }
    }).toThrow()
    expect(Object.keys(ICON_REGISTRY).length).toBe(before)
  })
})

describe('iconRegistry — 解析', () => {
  it('规范图标键直接解析', () => {
    for (const key of ICON_KEYS) {
      expect(resolveIconKey(key)).toBe(key)
    }
  })

  it('icon: 前缀解析（含旧别名）', () => {
    expect(resolveIconKey('icon:games')).toBe('game')
    expect(resolveIconKey('icon:game')).toBe('game')
    expect(resolveIconKey('icon:single-image')).toBe('single-image')
    expect(resolveIconKey(' icon:games ')).toBe('game')
    expect(resolveIconKey('icon:')).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey('icon:unknown-thing')).toBe(PLACEHOLDER_ICON_KEY)
  })

  it('资源类型 / 页面 ID 别名', () => {
    expect(resolveIconKey('games')).toBe('game')
    expect(resolveIconKey('game')).toBe('game')
    expect(resolveIconKey('soft')).toBe('software')
    expect(resolveIconKey('image')).toBe('manga')
    expect(resolveIconKey('images')).toBe('manga')
    expect(resolveIconKey('singleImage')).toBe('single-image')
    expect(resolveIconKey('singleimage')).toBe('single-image')
    expect(resolveIconKey('movie')).toBe('video')
    expect(resolveIconKey('animation')).toBe('anime')
    expect(resolveIconKey('web')).toBe('website')
    expect(resolveIconKey('anime-series')).toBe('anime')
    expect(resolveIconKey('videos')).toBe('video')
    expect(resolveIconKey('novels')).toBe('novel')
  })

  it('legacy Emoji 映射（含变体选择符形式）', () => {
    expect(resolveIconKey('🏠')).toBe('home')
    expect(resolveIconKey('🔍')).toBe('search')
    expect(resolveIconKey('🎮')).toBe('game')
    expect(resolveIconKey('🖼️')).toBe('manga') // 带 U+FE0F
    expect(resolveIconKey('💾')).toBe('software')
    expect(resolveIconKey('📺')).toBe('anime')
    expect(resolveIconKey('🌐')).toBe('website')
    expect(resolveIconKey('📦')).toBe('other')
    expect(resolveIconKey('⭐')).toBe('favorites')
    expect(resolveIconKey('⚙️')).toBe('settings')
    expect(resolveIconKey('⚠️')).toBe('warning')
    expect(resolveIconKey('✅')).toBe('check-circle')
    expect(resolveIconKey('❌')).toBe('x-circle')
    expect(resolveIconKey('▶️')).toBe('play')
    expect(resolveIconKey('✕')).toBe('close')
    expect(resolveIconKey('✓')).toBe('check')
    expect(resolveIconKey('↑')).toBe('chevron-up')
  })

  it('中文标签别名', () => {
    expect(resolveIconKey('主页')).toBe('home')
    expect(resolveIconKey('批量导入')).toBe('import')
    expect(resolveIconKey('游戏')).toBe('game')
    expect(resolveIconKey('本地存档')).toBe('database')
    expect(resolveIconKey('信息中心')).toBe('messages')
    expect(resolveIconKey('删除')).toBe('trash')
  })

  it('未知普通字符串 / 未知 Emoji / 空值 → placeholder', () => {
    expect(resolveIconKey('whatever')).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey('not-an-icon')).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey('🚀')).toBe(PLACEHOLDER_ICON_KEY) // 未知 Emoji
    expect(resolveIconKey('🤖🤖')).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey(null)).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey(undefined)).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey('')).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey('   ')).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey(0)).toBe(PLACEHOLDER_ICON_KEY)
  })

  it('不输出原始未知值（结果必须是注册键）', () => {
    for (const input of ['nope', '🚀', '🎯', '🔥', 'unknown-key']) {
      const out = resolveIconKey(input)
      expect(ICON_REGISTRY[out], `未知值 ${input} 解析到未注册键`).toBeTruthy()
      expect(out).not.toBe(input)
      expect(EMOJI_RE.test(out)).toBe(false)
    }
  })

  it('Unicode 组合形式（NFC 归一化）', () => {
    // 组合式输入：基础字符 + 组合标记 → 与预组合同解析（不影响注册表键）
    const composed = 'é' // é（组合）
    expect(resolveIconKey(composed)).toBe(PLACEHOLDER_ICON_KEY)
    // 变体选择符剥离：🖼(无 FE0F) 与 🖼️(带 FE0F) 一致
    expect(resolveIconKey('🖼')).toBe('manga')
    expect(resolveIconKey('🖼️')).toBe('manga')
  })

  it('输入对象 / 数组不得污染注册表', () => {
    const before = JSON.stringify(Object.keys(ICON_REGISTRY).sort())
    expect(resolveIconKey({})).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey([])).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey({ a: 1 })).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey([1, 2, 3])).toBe(PLACEHOLDER_ICON_KEY)
    expect(JSON.stringify(Object.keys(ICON_REGISTRY).sort())).toBe(before)
  })

  it('非原始值强制转换安全：不调用自定义 toString/valueOf，统一回退 placeholder', () => {
    // 数组
    expect(resolveIconKey(['home'])).toBe(PLACEHOLDER_ICON_KEY)
    // 普通对象（含恶意 toString：证明未被调用）
    let toStringCalled = false
    const evilObj = {
      toString: () => { toStringCalled = true; return 'home' },
      valueOf: () => { toStringCalled = true; return 'home' },
    }
    expect(resolveIconKey(evilObj)).toBe(PLACEHOLDER_ICON_KEY)
    expect(toStringCalled).toBe(false)
    // 包装对象
    expect(resolveIconKey(new String('home'))).toBe(PLACEHOLDER_ICON_KEY)
    // 函数
    const fn = (() => {}) as unknown as string
    expect(resolveIconKey(fn)).toBe(PLACEHOLDER_ICON_KEY)
    // Symbol / BigInt
    expect(resolveIconKey(Symbol('home') as unknown as string)).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey(10n as unknown as string)).toBe(PLACEHOLDER_ICON_KEY)
    // 非有限数字
    expect(resolveIconKey(NaN)).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey(Infinity)).toBe(PLACEHOLDER_ICON_KEY)
    expect(resolveIconKey(-Infinity)).toBe(PLACEHOLDER_ICON_KEY)
  })

  it('非原始值处理不污染注册表（键/值保持冻结且数量不变）', () => {
    const before = JSON.stringify(Object.keys(ICON_REGISTRY).sort())
    const beforeLen = Object.keys(ICON_REGISTRY).length
    resolveIconKey(['home'])
    resolveIconKey({ toString: () => 'home' })
    resolveIconKey(new String('home'))
    resolveIconKey((() => {}) as unknown as string)
    expect(JSON.stringify(Object.keys(ICON_REGISTRY).sort())).toBe(before)
    expect(Object.keys(ICON_REGISTRY).length).toBe(beforeLen)
    expect(Object.isFrozen(ICON_REGISTRY)).toBe(true)
    expect(Object.isFrozen(ICON_REGISTRY[PLACEHOLDER_ICON_KEY])).toBe(true)
    expect(Object.isFrozen(ICON_REGISTRY.home)).toBe(true)
  })
})

describe('iconRegistry — isIconKey / getIconDefinition / resolveIconSize', () => {
  it('isIconKey 只识别规范键（含 icon: 前缀），别名与未知值返回 false', () => {
    expect(isIconKey('home')).toBe(true)
    expect(isIconKey('icon:home')).toBe(true)
    expect(isIconKey('HOME')).toBe(true)
    expect(isIconKey('games')).toBe(false) // 别名不是键
    expect(isIconKey('🏠')).toBe(false) // legacy 值不是键
    expect(isIconKey('unknown')).toBe(false)
    expect(isIconKey(null)).toBe(false)
    expect(isIconKey(123)).toBe(false)
  })

  it('getIconDefinition 返回只读定义，未知键回退 placeholder', () => {
    const home = getIconDefinition('home')
    expect(home.nodes.length).toBeGreaterThan(0)
    const fallback = getIconDefinition('nonsense')
    expect(fallback).toBe(ICON_REGISTRY[PLACEHOLDER_ICON_KEY])
    const legacy = getIconDefinition('🎮')
    expect(legacy).toBe(ICON_REGISTRY.game)
  })

  it('resolveIconSize：安全数字 / 预定义尺寸 / 非法回退', () => {
    expect(resolveIconSize(24)).toBe(24)
    expect(resolveIconSize('lg')).toBe(20)
    expect(resolveIconSize('xl')).toBe(24)
    expect(resolveIconSize('16')).toBe(16)
    expect(resolveIconSize(8)).toBe(8)
    expect(resolveIconSize(200)).toBe(64) // 钳制
    expect(resolveIconSize(-5)).toBe(20) // 非法回退
    expect(resolveIconSize(0)).toBe(20)
    expect(resolveIconSize(NaN)).toBe(20)
    expect(resolveIconSize(Infinity)).toBe(20)
    expect(resolveIconSize('huge')).toBe(20)
    expect(resolveIconSize(null)).toBe(20)
    expect(resolveIconSize(undefined)).toBe(20)
  })

  it('listIconKeys 返回注册键副本，不可污染', () => {
    const keys = listIconKeys()
    expect(keys.length).toBe(ICON_KEYS.length)
    keys.push('fake' as never)
    expect(listIconKeys().length).toBe(ICON_KEYS.length)
  })

  it('渲染开关默认开启，可关闭并恢复（不影响注册表本身）', () => {
    expect(isIconRenderingEnabled()).toBe(true)
    const before = Object.keys(ICON_REGISTRY).length
    setIconRenderingEnabled(false)
    expect(isIconRenderingEnabled()).toBe(false)
    expect(Object.keys(ICON_REGISTRY).length).toBe(before) // 注册表不受影响
    setIconRenderingEnabled(true)
    expect(isIconRenderingEnabled()).toBe(true)
  })
})

// 静态一致性：SVG 文件属性与注册表定义不冲突（基础属性核对）
describe('iconRegistry — 静态一致', () => {
  let files: string[] = []
  beforeAll(() => {
    files = readdirSync(ICON_DIR).filter((f) => f.endsWith('.svg'))
  })

  it('SVG 文件名与注册表键一一对应', () => {
    const baseNames = files.map((f) => f.replace(/\.svg$/, ''))
    expect(baseNames.sort()).toEqual(listIconKeys().sort())
  })

  it('每个 SVG 顶层元素为 <svg> 且无内嵌文字节点', () => {
    for (const f of files) {
      const svg = readFileSync(resolve(ICON_DIR, f), 'utf8')
      expect(svg.trim().startsWith('<svg')).toBe(true)
      // 除路径/几何节点外，不应出现可读文本（无 <text>）
      expect(svg).not.toContain('<text')
    }
  })
})
