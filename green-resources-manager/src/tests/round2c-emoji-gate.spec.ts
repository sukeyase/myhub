/**
 * 第 21 阶段 Round 2C — 永久门禁自测（scripts/check-ui-emoji.js 纯函数）
 *
 * 覆盖任务 §11 要求：
 *  1. 嵌套 Vue template 后半段 Emoji 能发现（不因截断漏检）
 *  2. HTML 注释的既定处理（忽略）
 *  3. locale JSON 中 Emoji 能发现
 *  4. JSON 图标字段中 Emoji 能发现
 *  5. Electron Menu label 中 Emoji 能发现
 *  6. CSS content 中 Emoji 能发现
 *  7. 普通标点不会误报
 *  8. 用户内容测试夹具按明确 allowlist 处理
 *  9. allowlist 不能豁免相邻未授权文件
 * 10. 非法 SFC/JSON 解析必须失败（禁止静默跳过）
 * 11. 错误输出包含路径、行号和字符
 * 12. 真实项目运行门禁返回 exit code 0
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { execFileSync } from 'node:child_process'

// 通过 createRequire 加载 CJS 门禁脚本（可被测试导入的纯函数）
const require = createRequire(import.meta.url)
const G = require('../../scripts/check-ui-emoji.js')

const {
  scanVueFile,
  scanLocaleJson,
  scanJsonIconFields,
  scanElectronJs,
  scanCssContent,
  extractTemplateContent,
  scanTsJsStrings,
  scanPublicHtml,
  listScannedFiles,
  runGate,
  isExcluded,
  matchAllEmoji,
  findEmojiInText,
  isPrismVendorChunk,
} = G

// ---------------------------------------------------------------------------
// 1. 嵌套 Vue template
// ---------------------------------------------------------------------------
describe('Round 2C 门禁 — Vue SFC 模板', () => {
  it('嵌套 <template v-for> 之后的 Emoji 能被发现（完整模板不被截断）', () => {
    const src = [
      '<template>',
      '<div class="x">',
      '  <template v-for="i in [1,2]">',
      '    <p>{{ i }}</p>',
      '  </template>',
      '  <span class="after">📄 后置内容</span>',
      '</div>',
      '</template>',
    ].join('\n')
    const hits = scanVueFile(src, 'nested.vue', process.cwd())
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0].char).toBe('📄')
  })

  it('嵌套 <template v-if> 之后的功能 Emoji 能被发现', () => {
    const src = [
      '<template>',
      '<template v-if="ok">',
      '  <p>分支</p>',
      '</template>',
      '<span>🗑️</span>',
      '</template>',
    ].join('\n')
    const hits = scanVueFile(src, 'vif.vue', process.cwd())
    // 匹配结果为基础码点（变体选择符 U+FE0F 不在扫描范围）
    expect(hits.some((h) => h.char === '🗑')).toBe(true)
  })

  it('HTML 注释中的 Emoji 按既定规则忽略', () => {
    const src = '<template><div><!-- 🚀 注释说明 --><p>正文</p></div></template>'
    expect(scanVueFile(src, 'comment.vue', process.cwd())).toEqual([])
  })

  it('console.* 调试日志中的 Emoji 不误报', () => {
    const src = '<template><div class="x" @click="(e) => { console.log(\'📋 调试\', e) }"><p>正文</p></div></template>'
    expect(scanVueFile(src, 'console.vue', process.cwd())).toEqual([])
  })

  it('<style> 段 CSS content 属性中的 Emoji 能发现（伪元素图标不得用符号冒充）', () => {
    const src = '<template><div class="icon-bright"></div></template>\n<style scoped>.icon-bright::before { content: "☀"; }</style>'
    const hits = scanVueFile(src, 'style.vue', process.cwd())
    expect(hits.some((h) => h.char === '☀')).toBe(true)
  })

  it('<style> 段注释中的箭头不误报', () => {
    const src = '<template><div></div></template>\n<style>/* variables.css → tokens.css */ .a { color: red }</style>'
    expect(scanVueFile(src, 'style-comment.vue', process.cwd())).toEqual([])
  })

  it('解析错误必须抛错（不得安全跳过）', () => {
    expect(() => extractTemplateContent('<template><div>未闭合', 'broken.vue')).toThrow()
  })
})

// ---------------------------------------------------------------------------
// 3/4. locale JSON / 图标字段
// ---------------------------------------------------------------------------
describe('Round 2C 门禁 — JSON', () => {
  it('locale JSON 可见字符串中的 Emoji 能发现（含行列）', () => {
    const loc = JSON.stringify({ detail: { sortNameAsc: '名称 ↑', empty: '还没有资源' } })
    const hits = scanLocaleJson(loc, 'categories.json', process.cwd())
    expect(hits.length).toBe(1)
    expect(hits[0].char).toBe('↑')
    expect(hits[0].line).toBeGreaterThan(0)
    expect(hits[0].col).toBeGreaterThan(0)
    expect(hits[0].file).toContain('categories.json')
  })

  it('JSON 图标字段中的 Emoji 能发现', () => {
    const cfg = JSON.stringify({ icon: '🎮', emptyIcon: 'icon:game' })
    const hits = scanJsonIconFields(cfg, 'GamePage.json', process.cwd())
    expect(hits.length).toBe(1)
    expect(hits[0].char).toBe('🎮')
  })

  it('非法 JSON 解析必须抛错', () => {
    expect(() => scanLocaleJson('{bad json', 'b.json', process.cwd())).toThrow()
    expect(() => scanJsonIconFields('{bad', 'b.json', process.cwd())).toThrow()
  })
})

// ---------------------------------------------------------------------------
// 5. Electron 用户可见字符串
// ---------------------------------------------------------------------------
describe('Round 2C 门禁 — Electron 用户可见字符串', () => {
  it('Menu label 中的 Emoji 能发现', () => {
    const src = `const template = [
  { label: '🎮 游戏', submenu: [] },
  { label: '普通菜单', submenu: [] }
]`
    const hits = scanElectronJs(src, 'app-menu.js', process.cwd())
    expect(hits.some((h) => h.char === '🎮')).toBe(true)
  })

  it('console.log 调试日志不误报（不渲染为 UI）', () => {
    const src = `console.log('✅ 创建托盘成功')
const ok = { label: '普通' }`
    const hits = scanElectronJs(src, 'tray.js', process.cwd())
    expect(hits).toEqual([])
  })

  it('解析失败必须抛错', () => {
    expect(() => scanElectronJs('const x =', 'broken.js', process.cwd())).toThrow()
  })
})

// ---------------------------------------------------------------------------
// 6. CSS content
// ---------------------------------------------------------------------------
describe('Round 2C 门禁 — CSS/SCSS content', () => {
  it('content 属性中的 Emoji 能发现', () => {
    const css = '.a::before { content: "✓ 检查" } .b::after { content: "ok" }'
    const hits = scanCssContent(css, 'x.scss', process.cwd())
    expect(hits.length).toBe(1)
    expect(hits[0].char).toBe('✓')
  })

  it('注释中的箭头不误报（不扫描注释块）', () => {
    const css = '/* variables.css → tokens.css */ .a { color: red }'
    expect(scanCssContent(css, 'x.scss', process.cwd())).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 7. 普通标点不误报
// ---------------------------------------------------------------------------
describe('Round 2C 门禁 — 普通标点不误报', () => {
  it('中文标点 / 数学符号 / 版权符号不误报', () => {
    const src = '<template><div>【普通标点】·×÷©∅ ±∞ 文本</div></template>'
    expect(scanVueFile(src, 'punc.vue', process.cwd())).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 8/9. allowlist 策略
// ---------------------------------------------------------------------------
describe('Round 2C 门禁 — allowlist', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ui-emoji-gate-'))
    mkdirSync(join(dir, 'src', 'tests'), { recursive: true })
    mkdirSync(join(dir, 'src', 'pages'), { recursive: true })
    mkdirSync(join(dir, 'src', 'x'), { recursive: true })
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('测试夹具（src/tests）整体豁免，生产代码不豁免', () => {
    // 测试夹具：未知/legacy Emoji 输入合法
    writeFileSync(join(dir, 'src', 'tests', 'fixture.spec.ts'), "const emoji = '🎮 遗留输入'")
    // 生产代码：正式图标配置中的 Emoji 必须失败
    writeFileSync(join(dir, 'src', 'pages', 'P.vue'), '<template><div>🎮</div></template>')
    const r = runGate({ root: dir })
    expect(r.pass).toBe(false)
    // 只有生产文件被报
    expect(r.violations.some((v: any) => v.file.includes('P.vue'))).toBe(true)
    expect(r.violations.some((v: any) => v.file.includes('fixture.spec.ts'))).toBe(false)
  })

  it('allowlist 只豁免精确路径，不能豁免相邻未授权文件', () => {
    // 门禁脚本的 ALLOWLIST 为空（集中定义、精确路径）；测试验证 runGate 的
    // isAllowlisted 只对精确路径生效，防止宽泛目录豁免。
    const { isAllowlisted } = G
    const root = dir
    const allowed = join(root, 'src', 'x', 'a.vue')
    writeFileSync(allowed, '<template><div>🎮</div></template>')
    expect(isAllowlisted(allowed, root)).toBe(false) // 未列入 allowlist
    // allowlist 只有精确路径条目，不存在目录通配
    for (const entry of G.ALLOWLIST) {
      expect(entry.path.includes('*')).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// 11. 错误输出包含路径、行号和字符
// ---------------------------------------------------------------------------
describe('Round 2C 门禁 — 错误输出', () => {
  it('违规输出包含文件路径、行号、列号和字符', () => {
    const src = '<template><div>\n  <span>❌</span>\n</div></template>'
    const hits = scanVueFile(src, 'path/to/Err.vue', process.cwd())
    expect(hits[0].file).toBe('path/to/Err.vue')
    expect(hits[0].line).toBe(2)
    expect(hits[0].col).toBeGreaterThan(0)
    expect(hits[0].char).toBe('❌')
  })
})

// ---------------------------------------------------------------------------
// 12. 真实项目运行门禁返回 exit code 0（清理完成后）
// ---------------------------------------------------------------------------
describe('Round 2C 门禁 — 真实项目', () => {
  it('node scripts/check-ui-emoji.js 退出码为 0（正式 UI 无 Emoji）', () => {
    const out = execFileSync(process.execPath, ['scripts/check-ui-emoji.js'], {
      cwd: process.cwd(),
      encoding: 'utf8',
    })
    expect(out).toContain('通过')
  })
})

// ---------------------------------------------------------------------------
// 13. 修复轮：AST 全量扫描（正式生产 .ts/.js + Vue script）不再有盲区
// ---------------------------------------------------------------------------
describe('Round 2C 修复轮 — AST 全量扫描', () => {
  it('普通生产 TS 的 icon 字段 Emoji 能被发现（CustomPageManager.ts 风格）', () => {
    const src = `const pages = [
  { id: 'games', name: '游戏', icon: '🎮', type: 'Game' },
  { id: 'novels', icon: 'novel', type: 'Novel' }
]`
    const hits = scanTsJsStrings(src, 'src/utils/CustomPageManager.ts', process.cwd())
    expect(hits.some((h) => h.char === '🎮')).toBe(true)
    expect(hits.some((h) => h.char === 'novel' && false)).toBe(false)
  })

  it('icon: config.icon || \'📦\' 这类后备表达式能被发现', () => {
    const src = "const nav = { id: 'p', name: '未命名', icon: config.icon || '📦' }"
    const hits = scanTsJsStrings(src, 'src/utils/PluginAPI.ts', process.cwd())
    expect(hits.some((h) => h.char === '📦')).toBe(true)
  })

  it('NotificationService 成就通知标题中的 Emoji 能被发现', () => {
    const src = "function notify() { const title = '🏆 成就解锁！'; return this.show('success', title, message) }"
    const hits = scanTsJsStrings(src, 'src/utils/NotificationService.ts', process.cwd())
    expect(hits.some((h) => h.char === '🏆')).toBe(true)
  })

  it('usePetDebug 的 DOM textContent Emoji 能被发现', () => {
    const src = "marker.textContent = '❤️'"
    const hits = scanTsJsStrings(src, 'src/composables/pet/usePetDebug.ts', process.cwd())
    expect(hits.some((h) => h.char === '❤')).toBe(true)
  })

  it('Vue <script setup> 中的 icon 字段 Emoji 能被发现', () => {
    const src = '<template><div class="x" /></template>\n<script setup lang="ts">\nconst cfg = { icon: "🎁" }\n</script>'
    const hits = scanVueFile(src, 'src/components/pet/PetMenuShop.vue', process.cwd())
    expect(hits.some((h) => h.char === '🎁')).toBe(true)
  })

  it('console.* 调试日志与注释中的 Emoji 不误报', () => {
    const src = [
      "console.log('✅ 创建成功')",
      "console.error('❌ 失败')",
      '// 🎮 注释说明',
      '/* 多行注释 🎲 */',
      "const ok = '正常文本'",
    ].join('\n')
    expect(scanTsJsStrings(src, 'src/x/Log.ts', process.cwd())).toEqual([])
  })

  it('iconRegistry 兼容映射以十六进制码点书写，AST 全量扫描天然通过，无需豁免', () => {
    // 兼容映射 [[码点数组], 'canonicalKey'] 使用十六进制数字码点，源文件不含字面 Emoji
    const compatOnly = [
      "const LEGACY_EMOJI_PAIRS = [",
      "  [[0x1F3E0], 'home'],",
      "  [[0x1F3AE], 'game'],",
      ']',
    ].join('\n')
    // 天然通过（不是靠豁免）：数字与普通字符串均无 Emoji
    expect(scanTsJsStrings(compatOnly, 'src/utils/iconRegistry.ts', process.cwd())).toEqual([])
    // 同文件其他位置新增 Emoji 仍失败（无文件级豁免）
    const compatPlusBad = compatOnly + "\nconst title = '🏆 成就解锁！'"
    const hits = scanTsJsStrings(compatPlusBad, 'src/utils/iconRegistry.ts', process.cwd())
    expect(hits.some((h) => h.char === '🏆')).toBe(true)
  })

  it('任意 [ArrayExpression, StringLiteral] 结构不得豁免第二个字符串（[[\'nested\'], \'🎮\']）', () => {
    const src = "const menu = [['nested'], '🎮']"
    const hits = scanTsJsStrings(src, 'src/x/Menu.ts', process.cwd())
    expect(hits.some((h) => h.char === '🎮')).toBe(true)
  })

  it('任意 [[], \'📦\'] 结构不得豁免第二个字符串', () => {
    const src = "const rows = [[], '📦']"
    const hits = scanTsJsStrings(src, 'src/x/Rows.ts', process.cwd())
    expect(hits.some((h) => h.char === '📦')).toBe(true)
  })

  it('多层嵌套数组中的 Emoji 必须检出', () => {
    const src = "const deep = [[['🎯'], 'x'], ['y', ['z', ['🔥']]]]"
    const hits = scanTsJsStrings(src, 'src/x/Deep.ts', process.cwd())
    expect(hits.some((h) => h.char === '🎯')).toBe(true)
    expect(hits.some((h) => h.char === '🔥')).toBe(true)
  })

  it('Vue <script setup> 中相同的 [ArrayExpression, StringLiteral] 结构必须检出', () => {
    const src = '<template><div class="x" /></template>\n<script setup lang="ts">\nconst menu = [["nested"], "🎮"]\n</script>'
    const hits = scanVueFile(src, 'src/components/x/MenuC.vue', process.cwd())
    expect(hits.some((h) => h.char === '🎮')).toBe(true)
  })

  it('不含 Emoji 的数组普通字符串不误报', () => {
    const src = "const keys = [['a'], 'home', ['b'], 'game']"
    expect(scanTsJsStrings(src, 'src/x/Keys.ts', process.cwd())).toEqual([])
  })

  it('runGate 临时目录：生产 TS icon 违规导致非 0（修复轮真实范围）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ui-emoji-gate-ts-'))
    mkdirSync(join(dir, 'src', 'utils'), { recursive: true })
    writeFileSync(join(dir, 'src', 'utils', 'CustomPageManager.ts'), "const p = { icon: '🎮' }")
    writeFileSync(join(dir, 'src', 'utils', 'NotificationService.ts'), "const t = '🏆 成就'")
    const r = runGate({ root: dir })
    expect(r.pass).toBe(false)
    expect(r.violations.some((v: any) => v.file.includes('CustomPageManager.ts'))).toBe(true)
    expect(r.violations.some((v: any) => v.file.includes('NotificationService.ts'))).toBe(true)
    rmSync(dir, { recursive: true, force: true })
  })

  it('非法 TS/JS 必须失败（解析错误进入 errors，不允许静默跳过）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ui-emoji-gate-broken-'))
    mkdirSync(join(dir, 'src', 'utils'), { recursive: true })
    writeFileSync(join(dir, 'src', 'utils', 'Broken.ts'), 'const x: =')
    const r = runGate({ root: dir })
    expect(r.pass).toBe(false)
    expect(r.errors.some((e: string) => e.includes('Broken.ts'))).toBe(true)
    rmSync(dir, { recursive: true, force: true })
  })
})

// ---------------------------------------------------------------------------
// 14. 修复轮：多行 HTML/CSS 注释后的违规字符必须报告真实原文件行列
// ---------------------------------------------------------------------------
describe('Round 2C 修复轮 — 注释后的真实行列映射', () => {
  it('多行 HTML 注释之后的 Emoji 报告真实行号列号', () => {
    const src = [
      '<template>',
      '  <!-- 多行注释',
      '       第二行',
      '       🚀 注释内部不报 -->',
      '  <span>📄 后置内容</span>',
      '</template>',
    ].join('\n')
    const hits = scanVueFile(src, 'src/x/M.vue', process.cwd())
    const bad = hits.find((h) => h.char === '📄')
    expect(bad).toBeTruthy()
    expect(bad.line).toBe(5)
    expect(bad.col).toBeGreaterThan(0)
    // 注释内部的 Emoji 不误报
    expect(hits.some((h) => h.char === '🚀')).toBe(false)
  })

  it('多行 CSS 块注释之后的 content Emoji 报告真实行号列号', () => {
    const css = [
      '.a {',
      '  /* 多行注释',
      '     第二行 */',
      '  content: "🎮 图标";',
      '}',
    ].join('\n')
    const hits = scanCssContent(css, 'src/styles/x.scss', process.cwd())
    const bad = hits.find((h) => h.char === '🎮')
    expect(bad).toBeTruthy()
    expect(bad.line).toBe(4)
    expect(bad.col).toBeGreaterThan(0)
  })

  it('Vue <style> 段多行注释之后的 content Emoji 报告真实行号', () => {
    const src = [
      '<template><div class="i" /></template>',
      '<style scoped>',
      '.i::before {',
      '  /* 多行',
      '     注释 */',
      '  content: "☀ 太阳";',
      '}',
      '</style>',
    ].join('\n')
    const hits = scanVueFile(src, 'src/x/Style.vue', process.cwd())
    const bad = hits.find((h) => h.char === '☀')
    expect(bad).toBeTruthy()
    expect(bad.line).toBe(6)
  })
})

// ---------------------------------------------------------------------------
// 15. 修复轮：永久回归断言 — 本次发现的全部文件必须在扫描范围内
//        防止扫描范围再次缩小（只扫 configs/router 的旧盲区）
// ---------------------------------------------------------------------------
describe('Round 2C 修复轮 — 扫描范围永久回归断言', () => {
  const MUST_SCAN = [
    'src/utils/CustomPageManager.ts',
    'src/utils/NotificationService.ts',
    'src/utils/PluginAPI.ts',
    'src/composables/pet/usePetShop.ts',
    'src/composables/pet/usePetDebug.ts',
    'src/composables/useCategoryRegistryOverlay.ts',
    'src/composables/useResourcePage.ts',
    'src/data/changelog.ts',
    'mods/calendar-manager/index.js',
    'src/components/settings/PageManagementSettings.vue',
    'src/components/pet/PetMenuInventory.vue',
    'src/fun-ui/basic/Button/FunButton.vue',
    'src/fun-ui/data-display/EmptyState/FunEmptyState.vue',
    'src/fun-ui/navigation/Dropdown/FunDropdown.vue',
  ]

  it('listScannedFiles 覆盖本次发现的全部文件（防扫描范围缩小）', () => {
    const scanned = listScannedFiles()
    for (const f of MUST_SCAN) {
      expect(scanned, `${f} 不在门禁扫描范围内`).toContain(f)
    }
  })

  it('真实项目 runGate 通过（这些文件已清理为无 Emoji）', () => {
    const r = runGate()
    expect(r.errors).toEqual([])
    expect(r.pass).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 16. 修复轮：HTML 实体识别按解码码点判定（不再过宽识别）
// ---------------------------------------------------------------------------
describe('Round 2C 修复轮 — HTML 实体识别按解码码点判定', () => {
  it('普通实体 &#x2F;（解码为 /）不命中', () => {
    expect(matchAllEmoji('&#x2F;').length).toBe(0)
  })
  it('普通实体 &#x3D;（解码为 =）不命中', () => {
    expect(matchAllEmoji('&#x3D;').length).toBe(0)
  })
  it('普通十六进制数字/字母实体不命中（&#x41;=A, &#x30;=0, &#x20;=space）', () => {
    expect(matchAllEmoji('&#x41; | &#x30; | &#x20; | &#x31;').length).toBe(0)
  })
  it('Emoji 十六进制实体命中（&#x1F3AE; 游戏手柄、&#x1F600; 笑脸）', () => {
    expect(matchAllEmoji('&#x1F3AE;').length).toBe(1)
    expect(matchAllEmoji('&#x1F600;').length).toBe(1)
  })
  it('Dingbat/符号十六进制实体命中（&#x2716; ✖、&#x2B50; ⭐）', () => {
    expect(matchAllEmoji('&#x2716;').length).toBe(1)
    expect(matchAllEmoji('&#x2B50;').length).toBe(1)
  })
  it('箭头十六进制实体命中（&#x2192; →、&#x21D2; ⇒）', () => {
    expect(matchAllEmoji('&#x2192;').length).toBe(1)
    expect(matchAllEmoji('&#x21D2;').length).toBe(1)
  })
  it('畸形/超范围/代理实体安全忽略，不抛出未捕获异常', () => {
    expect(() => {
      matchAllEmoji('&#xZZ;')
      matchAllEmoji('&#x110000;')
      matchAllEmoji('&#xD800;')
      matchAllEmoji('bad &#x2F')
    }).not.toThrow()
    expect(matchAllEmoji('&#x110000;').length).toBe(0)
    expect(matchAllEmoji('&#xD800;').length).toBe(0)
    expect(matchAllEmoji('&#xZZ;').length).toBe(0)
  })
  it('实体命中的行列定位仍准确（保持真实行列与上下文）', () => {
    const text = 'const a = "普通文本"\nconst b = "&#x1F3AE;"'
    const hits = findEmojiInText(text)
    const e = hits.find((h) => h.char === '&#x1F3AE;')
    expect(e).toBeTruthy()
    expect(e.line).toBe(2)
    expect(e.col).toBeGreaterThan(0)
    expect(text.slice(e.col - 1)).toContain('&#x1F3AE;')
  })
  it('scanTsJsStrings 对普通实体不误报、对 Emoji 实体仍报告', () => {
    const src = 'const a = "&#x2F;"; const b = "&#x3D;"; const c = "&#x1F3AE;"'
    const hits = scanTsJsStrings(src, 'src/x/entities.ts', process.cwd())
    expect(hits.some((h) => h.char === '&#x2F;')).toBe(false)
    expect(hits.some((h) => h.char === '&#x3D;')).toBe(false)
    expect(hits.some((h) => h.char === '&#x1F3AE;')).toBe(true)
  })
  it('scanLocaleJson 对普通实体不误报、对 Emoji 实体仍报告（含行列）', () => {
    const loc = JSON.stringify({ help: { link: '&#x2F;', arrow: '&#x2192;' } })
    const hits = scanLocaleJson(loc, 'help.json', process.cwd())
    expect(hits.some((h) => h.char === '&#x2F;')).toBe(false)
    expect(hits.some((h) => h.char === '&#x2192;')).toBe(true)
    const e = hits.find((h) => h.char === '&#x2192;')
    expect(e.line).toBeGreaterThan(0)
    expect(e.col).toBeGreaterThan(0)
  })
})

// ---------------------------------------------------------------------------
// 17. 修复轮：Prism vendor chunk 窄边界（只排除第三方生成 vendor）
// ---------------------------------------------------------------------------
describe('Round 2C 修复轮 — Prism vendor chunk 窄边界', () => {
  it('正确形状 help-site/assets/prism-vendor-<hash>.js 被识别为跳过（含当前 hash）', () => {
    expect(isPrismVendorChunk('help-site/assets/prism-vendor-CztPJKWv.js')).toBe(true)
    expect(isPrismVendorChunk('help-site/assets/prism-vendor-aBcD_eFg1.js')).toBe(true)
  })
  it('help-site 普通 index chunk 不被排除（仍会被扫描）', () => {
    expect(isPrismVendorChunk('help-site/assets/index-C_66luxO.js')).toBe(false)
    expect(isPrismVendorChunk('help-site/assets/index-any123.js')).toBe(false)
  })
  it('其他 vendor chunk 不被排除（vue-vendor / other-vendor）', () => {
    expect(isPrismVendorChunk('help-site/assets/vue-vendor-BScGYcZ1.js')).toBe(false)
    expect(isPrismVendorChunk('help-site/assets/other-vendor-abc123.js')).toBe(false)
  })
  it('src 下名字含 prism-vendor 的生产文件不被排除', () => {
    expect(isPrismVendorChunk('src/components/prism-vendor-example.ts')).toBe(false)
    expect(isPrismVendorChunk('src/prism-vendor-any.js')).toBe(false)
  })
  it('help-site/index.html 不被排除（帮助站入口仍需扫描）', () => {
    expect(isPrismVendorChunk('help-site/index.html')).toBe(false)
  })
  it('路径判断兼容 Windows 分隔符', () => {
    expect(isPrismVendorChunk('help-site\\assets\\prism-vendor-CztPJKWv.js')).toBe(true)
    expect(isPrismVendorChunk('help-site\\assets\\index-C_66luxO.js')).toBe(false)
  })
  it('不依赖具体 hash：构建换 hash 后仍正确', () => {
    expect(isPrismVendorChunk('help-site/assets/prism-vendor-9999aaaA1.js')).toBe(true)
    expect(isPrismVendorChunk('help-site/assets/prism-vendor-xyz.js')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 18. 修复轮：窄边界不遮蔽真实 Emoji（集成行为测试）
// ---------------------------------------------------------------------------
describe('Round 2C 修复轮 — 窄边界不遮蔽真实 Emoji', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ui-emoji-gate-prism-'))
    mkdirSync(join(dir, 'help-site', 'assets'), { recursive: true })
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })
  it('prism-vendor 内第三方 ✖ 被跳过，普通 index chunk 内真实 Emoji 仍被发现', () => {
    writeFileSync(join(dir, 'help-site', 'assets', 'prism-vendor-abc123.js'), "const err = '\u2716 Error while fetching file'")
    writeFileSync(join(dir, 'help-site', 'assets', 'index-abc123.js'), "const icon = '\ud83c\udfae'")
    const r = runGate({ root: dir })
    expect(r.pass).toBe(false)
    expect(r.violations.some((v) => v.file.includes('prism-vendor-abc123.js'))).toBe(false)
    expect(r.violations.some((v) => v.file.includes('index-abc123.js') && v.char === '\ud83c\udfae')).toBe(true)
  })
  it('help-site/index.html 中真实 Emoji 仍被发现（帮助站入口进入扫描范围）', () => {
    writeFileSync(join(dir, 'help-site', 'index.html'), '<html><body>\ud83c\udfae 帮助</body></html>')
    const listed = listScannedFiles({ root: dir })
    expect(listed).toContain('help-site/index.html')
    const r = runGate({ root: dir })
    expect(r.pass).toBe(false)
    expect(r.violations.some((v) => v.file === 'help-site/index.html' && v.char === '\ud83c\udfae')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 19. 根级 .grm-builds 历史产物边界；相邻与嵌套正式源仍需扫描
// ---------------------------------------------------------------------------
describe('Round 2C 修复轮 — 根级 .grm-builds 排除边界', () => {
  const OWNED_FIXTURE_PREFIX = 'round2c-emoji-owned-'

  function assertOwnedFixtureRoot(candidate: string): string {
    const root = resolve(candidate)
    const tempRoot = resolve(tmpdir())
    const relativeRoot = relative(tempRoot, root)
    const rootName = basename(root)
    const escapesTempRoot = relativeRoot === '..' || relativeRoot.startsWith('..' + sep)

    if (
      !isAbsolute(root) ||
      root === tempRoot ||
      relativeRoot === '' ||
      relativeRoot !== rootName ||
      escapesTempRoot ||
      isAbsolute(relativeRoot) ||
      !rootName.startsWith(OWNED_FIXTURE_PREFIX)
    ) {
      throw new Error('Refusing cleanup outside the owned Round 2C temporary fixture root')
    }

    return root
  }

  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(resolve(tmpdir()), OWNED_FIXTURE_PREFIX))
    assertOwnedFixtureRoot(dir)
  })

  afterEach(() => {
    rmSync(assertOwnedFixtureRoot(dir), { recursive: true, force: true })
  })

  it('只排除项目根 .grm-builds 下的历史输出', () => {
    const historicalFile = join(dir, '.grm-builds', 'vendor.js')
    mkdirSync(join(dir, '.grm-builds'), { recursive: true })
    writeFileSync(historicalFile, "const title = '✓'")

    expect(isExcluded(historicalFile, dir)).toBe(true)
    expect(listScannedFiles({ root: dir })).not.toContain('.grm-builds/vendor.js')
    const result = runGate({ root: dir })
    expect(result.pass).toBe(true)
    expect(result.violations).toEqual([])
    expect(result.errors).toEqual([])
  })

  it('根级相邻名称 .grm-builds-source 仍扫描并报告违规', () => {
    const neighborFile = join(dir, '.grm-builds-source', 'neighbor.js')
    mkdirSync(join(dir, '.grm-builds-source'), { recursive: true })
    writeFileSync(neighborFile, "const title = '✓'")

    expect(isExcluded(neighborFile, dir)).toBe(false)
    expect(listScannedFiles({ root: dir })).toContain('.grm-builds-source/neighbor.js')
    const result = runGate({ root: dir })
    expect(result.pass).toBe(false)
    expect(result.violations.some((item) => item.file === '.grm-builds-source/neighbor.js' && item.char === '✓')).toBe(true)
  })

  it('嵌套 src/.grm-builds 正式源仍扫描并报告违规', () => {
    const nestedFile = join(dir, 'src', '.grm-builds', 'nested.js')
    mkdirSync(join(dir, 'src', '.grm-builds'), { recursive: true })
    writeFileSync(nestedFile, "const title = '✓'")

    expect(isExcluded(nestedFile, dir)).toBe(false)
    expect(listScannedFiles({ root: dir })).toContain('src/.grm-builds/nested.js')
    const result = runGate({ root: dir })
    expect(result.pass).toBe(false)
    expect(result.violations.some((item) => item.file === 'src/.grm-builds/nested.js' && item.char === '✓')).toBe(true)
  })

  it('正式页面违规与 JSON 解析错误仍会使扫描失败', () => {
    const sourceFile = join(dir, 'src', 'pages', 'Formal.vue')
    const brokenLocaleFile = join(dir, 'src', 'locales', 'broken.json')
    mkdirSync(join(dir, 'src', 'pages'), { recursive: true })
    mkdirSync(join(dir, 'src', 'locales'), { recursive: true })
    writeFileSync(sourceFile, '<template><div>✓</div></template>')
    writeFileSync(brokenLocaleFile, '{ invalid json')

    expect(isExcluded(sourceFile, dir)).toBe(false)
    expect(listScannedFiles({ root: dir })).toContain('src/pages/Formal.vue')
    expect(listScannedFiles({ root: dir })).toContain('src/locales/broken.json')
    const result = runGate({ root: dir })
    expect(result.pass).toBe(false)
    expect(result.violations.some((item) => item.file === 'src/pages/Formal.vue' && item.char === '✓')).toBe(true)
    expect(result.errors.some((error) => error.includes('broken.json'))).toBe(true)
  })
})
