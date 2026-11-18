/**
 * 设计令牌静态断言（第 21 阶段 Round 1，设计报告 §12.2 tokens.spec.ts）
 *
 * - 必需令牌键存在（§5.1/§5.2/§5.3 核心集）；
 * - 旧名别名覆盖新名（§5.1 别名层）；
 * - 暗色覆盖集完整（[data-theme="dark"] 覆盖 tokens.css :root 全部色彩/背景/阴影令牌）；
 * - 四语言字体栈（§5.2 Windows 面向），默认栈不假设 Noto/思源安装；
 * - 密度/圆角/阴影档位与 prefers-reduced-motion 机制存在。
 *
 * 纯静态断言，不加载任何样式到 DOM。
 */
import { describe, it, expect } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

function resolveStyles(...parts: string[]): string {
  return path.resolve(process.cwd(), 'src', 'styles', ...parts)
}

const tokensCss = fs.readFileSync(resolveStyles('base', 'tokens.css'), 'utf-8')
const darkCss = fs.readFileSync(resolveStyles('themes', 'dark.css'), 'utf-8')
const legacyCss = fs.readFileSync(resolveStyles('themes', 'legacy.css'), 'utf-8')
const customCss = fs.readFileSync(resolveStyles('themes', 'custom.css'), 'utf-8')

/** 提取 CSS 中所有 --xxx: 变量键 */
function extractVarKeys(css: string): string[] {
  const out = new Set<string>()
  const re = /(--[a-zA-Z0-9-]+)\s*:/g
  let m: RegExpExecArray | null
  while ((m = re.exec(css)) !== null) out.add(m[1])
  return [...out]
}

/** 提取某选择器块 */
function extractBlock(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) return ''
  const end = css.indexOf('}', start)
  return css.slice(start, end)
}

const rootBlock = extractBlock(tokensCss, ':root')
const darkBlock = extractBlock(darkCss, '[data-theme="dark"]')

describe('必需令牌键存在（§5.1/§5.2/§5.3）', () => {
  const REQUIRED_KEYS = [
    // 品牌/强调色
    '--color-primary', '--color-primary-hover', '--color-primary-active', '--color-primary-soft',
    '--color-accent', '--color-accent-hover', '--color-accent-soft',
    // 表面/边框
    '--bg-page', '--bg-card', '--bg-sidebar', '--bg-sidebar-header',
    '--bg-sidebar-hover', '--bg-sidebar-active', '--bg-popover', '--bg-overlay',
    '--bg-input', '--bg-input-hover',
    '--text-primary', '--text-secondary', '--text-tertiary', '--text-disabled', '--text-inverse',
    '--border-color', '--border-color-strong', '--border-color-input',
    // 语义状态色
    '--status-success', '--status-success-soft', '--status-warning', '--status-warning-soft',
    '--status-error', '--status-error-soft', '--status-info', '--status-info-soft',
    // 封面占位
    '--cover-placeholder-bg', '--cover-placeholder-fg', '--cover-placeholder-radius',
    // 阴影
    '--shadow-xs', '--shadow-sm', '--shadow-md', '--shadow-lg',
    // 动效
    '--ease-out', '--duration-fast', '--duration-base', '--duration-slow',
    // 密度/圆角
    '--density', '--radius-sm', '--radius-md', '--radius-lg', '--radius-xl', '--radius-pill',
    // 字体
    '--font-family-base', '--font-family-mono', '--font-scale',
    '--font-size-xs', '--font-size-sm', '--font-size-base', '--font-size-md',
    '--font-size-lg', '--font-size-xl', '--font-size-2xl',
    '--font-weight-regular', '--font-weight-medium', '--font-weight-semibold', '--font-weight-bold',
    '--line-height-tight', '--line-height-base', '--line-height-relaxed', '--letter-spacing-title',
    // 背景令牌桥
    '--app-background-url', '--app-background-fit', '--app-background-fixed',
    '--app-background-blur', '--app-background-overlay',
  ]

  it.each(REQUIRED_KEYS)('%s 已定义于 tokens.css :root', (key) => {
    expect(rootBlock).toContain(`${key}:`)
  })

  it('旧间距变量已改为 density 系数 calc（density=1 时保持既有值）', () => {
    expect(rootBlock).toContain('--spacing-sm: calc(8px * var(--density));')
    expect(rootBlock).toContain('--density: 1;')
  })
})

describe('旧名别名覆盖新名（§5.1 别名层）', () => {
  const ALIAS_MAP: Array<[oldName: string, newName: string]> = [
    ['--bg-primary', '--bg-page'],
    ['--bg-secondary', '--bg-card'],
    ['--bg-tertiary', '--bg-popover'],
    ['--accent-color', '--color-accent'],
    ['--accent-hover', '--color-accent-hover'],
    ['--accent-color-20', '--color-accent-soft'],
    ['--primary-color', '--color-primary'],
    ['--primary-hover', '--color-primary-hover'],
    ['--success-color', '--status-success'],
    ['--warning-color', '--status-warning'],
    ['--danger-color', '--status-error'],
  ]

  it.each(ALIAS_MAP)('%s → var(%s)', (oldName, newName) => {
    const re = new RegExp(`${oldName}\\s*:\\s*var\\(${newName}\\)`, 'g')
    expect(rootBlock).toMatch(re)
  })

  it('同名令牌（--text-primary 等）新旧一致，无自引用别名', () => {
    // 同名令牌不应出现 --text-primary: var(--text-primary) 这类自引用
    for (const key of ['--text-primary', '--text-secondary', '--text-tertiary', '--border-color']) {
      expect(rootBlock).not.toContain(`${key}: var(${key})`)
    }
  })
})

describe('暗色覆盖集完整（[data-theme="dark"]）', () => {
  // 排除：旧名别名（自动跟随）、主题无关令牌
  const ALIAS_KEYS = new Set([
    '--bg-primary', '--bg-secondary', '--bg-tertiary', '--accent-color', '--accent-hover',
    '--accent-color-20', '--primary-color', '--primary-hover', '--success-color',
    '--warning-color', '--danger-color', '--cover-placeholder-radius',
  ])

  it('dark.css 覆盖 tokens.css :root 全部色彩/背景/阴影令牌', () => {
    const rootKeys = extractVarKeys(rootBlock).filter(k =>
      /^--(color|bg|text|border|status|cover|shadow)-/.test(k) && !ALIAS_KEYS.has(k),
    )
    expect(rootKeys.length).toBeGreaterThan(30)
    const darkKeys = new Set(extractVarKeys(darkBlock))
    const missing = rootKeys.filter(k => !darkKeys.has(k))
    expect(missing).toEqual([])
  })

  it('[data-theme="dark"] 选择器存在', () => {
    expect(darkCss).toContain('[data-theme="dark"]')
  })
})

describe('四语言字体栈（§5.2 Windows 面向）', () => {
  it('zh-CN：Segoe UI → Microsoft YaHei UI → Microsoft YaHei', () => {
    expect(tokensCss).toContain('"Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif')
  })
  it('zh-TW：Segoe UI → Microsoft JhengHei UI → Microsoft JhengHei', () => {
    expect(tokensCss).toContain('"Segoe UI", "Microsoft JhengHei UI", "Microsoft JhengHei", sans-serif')
  })
  it('ja：Segoe UI → Yu Gothic UI → Meiryo', () => {
    expect(tokensCss).toContain('"Segoe UI", "Yu Gothic UI", "Meiryo", sans-serif')
  })
  it('en：Segoe UI → Arial', () => {
    expect(tokensCss).toContain('--font-family-base: "Segoe UI", Arial, sans-serif;')
  })
  it('默认字体栈不假设 Noto/思源随 Windows 安装', () => {
    const fontLines = tokensCss.split('\n').filter(l => l.includes('font-family'))
    for (const line of fontLines) {
      expect(line.toLowerCase()).not.toContain('noto')
      expect(line.toLowerCase()).not.toContain('source han')
    }
  })
  it('mono 栈：Cascadia Mono → Consolas', () => {
    expect(tokensCss).toContain('--font-family-mono: "Cascadia Mono", Consolas, monospace;')
  })
  it(':lang() 选择器按语言切换（html lang 由 i18n 维护，无需 JS 干预）', () => {
    expect(tokensCss).toContain(':root:lang(zh-CN)')
    expect(tokensCss).toContain(':root:lang(zh-TW)')
    expect(tokensCss).toContain(':root:lang(ja)')
  })
})

describe('档位与动效机制', () => {
  it('密度档位 compact/relaxed 存在，comfortable 为默认', () => {
    expect(rootBlock).toContain('--density: 1;')
    expect(tokensCss).toContain('[data-density="compact"]')
    expect(tokensCss).toContain('[data-density="relaxed"]')
  })
  it('圆角档位 small/large 存在，medium 为默认', () => {
    expect(tokensCss).toContain('[data-radius="small"]')
    expect(tokensCss).toContain('[data-radius="large"]')
    // 默认值 = 既有圆角值（零回归）
    expect(rootBlock).toContain('--radius-sm: 4px;')
    expect(rootBlock).toContain('--radius-pill: 999px;')
  })
  it('阴影档位 flat/soft 存在，normal 为默认', () => {
    expect(tokensCss).toContain('[data-shadow="flat"]')
    expect(tokensCss).toContain('[data-shadow="soft"]')
  })
  it('prefers-reduced-motion 降级块存在', () => {
    expect(tokensCss).toContain('@media (prefers-reduced-motion: reduce)')
  })
  it('系统深色偏好兜底（JS 未写 data-theme 时的 auto 支持）', () => {
    expect(tokensCss).toContain('@media (prefers-color-scheme: dark)')
    expect(tokensCss).toContain(':root:not([data-theme])')
  })
})

describe('每个内置主题下旧名别名生效（修复版：逐主题断言）', () => {
  const ALIAS_PAIRS: Array<[string, string]> = [
    ['--bg-primary', '--bg-page'],
    ['--bg-secondary', '--bg-card'],
    ['--bg-tertiary', '--bg-popover'],
    ['--accent-color', '--color-accent'],
    ['--accent-hover', '--color-accent-hover'],
    ['--accent-color-20', '--color-accent-soft'],
    ['--primary-color', '--color-primary'],
    ['--primary-hover', '--color-primary-hover'],
    ['--success-color', '--status-success'],
    ['--warning-color', '--status-warning'],
    ['--danger-color', '--status-error'],
  ]

  const THEMES: Array<{ name: string; source: string; selector: string }> = [
    { name: 'dark', source: darkCss, selector: '[data-theme="dark"]' },
    { name: 'ukiyoe', source: legacyCss, selector: '[data-theme="ukiyoe"]' },
    { name: 'chinese', source: legacyCss, selector: '[data-theme="chinese"]' },
    { name: 'forest', source: legacyCss, selector: '[data-theme="forest"]' },
    { name: 'ocean', source: legacyCss, selector: '[data-theme="ocean"]' },
    { name: 'cream', source: legacyCss, selector: '[data-theme="cream"]' },
    { name: 'custom', source: customCss, selector: '[data-theme="custom"]' },
  ]

  it.each(THEMES.map(t => t.name))('主题 %s 的块内声明全部旧名别名（var 引用新令牌）', (themeName) => {
    const theme = THEMES.find(t => t.name === themeName)!
    const blockStart = theme.source.indexOf(`${theme.selector} {`)
    expect(blockStart).toBeGreaterThanOrEqual(0)
    const blockEnd = theme.source.indexOf('}', blockStart)
    const block = theme.source.slice(blockStart, blockEnd)

    for (const [oldName, newName] of ALIAS_PAIRS) {
      const re = new RegExp(`${oldName}\\s*:\\s*var\\(${newName}\\)`)
      expect(block).toMatch(re)
    }
    // 该块内不得出现覆盖别名的裸值（例如 --bg-primary: #xxx）
    // 注意：排除必须跨过冒号后的空白（(?!\s*var\()），否则 \s* 回退导致误报
    for (const [oldName] of ALIAS_PAIRS) {
      const bareRe = new RegExp(`${oldName}\\s*:(?!\\s*var\\()`)
      expect(block).not.toMatch(bareRe)
    }
  })

  it('主题块（dark/legacy/custom）在 tokens.css 之后加载，别名同优先级后声明覆盖 variables.css 旧值', () => {
    // main.scss 顺序：variables.css → tokens.css → themes/*.css
    const mainScss = fs.readFileSync(resolveStyles('..', 'main.scss'), 'utf-8')
    const variablesIdx = mainScss.indexOf('variables.css')
    const tokensIdx = mainScss.indexOf('tokens.css')
    const themesIdx = mainScss.indexOf('styles/themes/')
    expect(variablesIdx).toBeGreaterThanOrEqual(0)
    expect(tokensIdx).toBeGreaterThan(variablesIdx)
    expect(themesIdx).toBeGreaterThan(tokensIdx)
  })
})

describe('主题骨架文件', () => {
  it('legacy.css 覆盖 dark 与五个保留的命名主题', () => {
    for (const theme of ['dark', 'ukiyoe', 'chinese', 'forest', 'ocean', 'cream']) {
      expect(legacyCss).toContain(`[data-theme="${theme}"]`)
    }
  })
  it('custom.css 为 [data-theme="custom"] 占位（JS 注入位）', () => {
    expect(customCss).toContain('[data-theme="custom"]')
  })
  it('ukiyoe 使用当前纸墨色阶并移除旧 light 黄油表面', () => {
    expect(extractBlock(legacyCss, '[data-theme="ukiyoe"]')).toContain('--bg-page: #f3efe6;')
    expect(legacyCss).not.toContain('--bg-page: #fffcf7;')
  })
})

describe('默认配色的可读性', () => {
  function color(role: string, source = rootBlock): string {
    const value = source.match(new RegExp(`${role}:\\s*(#[0-9a-f]{6});`, 'i'))?.[1]
    if (!value) throw new Error(`Missing default color: ${role}`)
    return value
  }

  function luminance(hex: string): number {
    const channels = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255)
      .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
  }

  function contrast(first: string, second: string): number {
    const values = [luminance(first), luminance(second)]
    return (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05)
  }

  it('正文、次要文本和语义色在默认内容表面达到 4.5:1', () => {
    for (const foreground of [
      '--text-primary', '--text-secondary', '--text-tertiary', '--color-primary', '--color-accent',
      '--status-success', '--status-warning', '--status-error', '--status-info',
    ]) {
      for (const background of ['--bg-page', '--bg-card', '--bg-popover']) {
        expect(contrast(color(foreground), color(background)), `${foreground}/${background}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('默认输入边界在页面和卡片表面达到 3:1', () => {
    for (const background of ['--bg-page', '--bg-card']) {
      expect(contrast(color('--border-color-input'), color(background)), background).toBeGreaterThanOrEqual(3)
    }
  })

  it('A/B/D 深色语义文字在各主题内容表面达到 4.5:1', () => {
    const abdCss = fs.readFileSync(resolveStyles('themes', 'abd.css'), 'utf-8')
    const nightStatuses = extractBlock(tokensCss, ':is([data-theme="a"], [data-theme="b"], [data-theme="d"])[data-color-scheme="dark"]')
    for (const theme of ['a', 'b', 'd']) {
      const themeNight = extractBlock(abdCss, `[data-theme="${theme}"][data-color-scheme="dark"]`)
      for (const status of ['success', 'warning', 'error', 'info']) {
        for (const surface of ['page', 'card', 'popover']) {
          expect(contrast(color(`--status-${status}`, nightStatuses), color(`--bg-${surface}`, themeNight)), `${theme}/${status}/${surface}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })
})
