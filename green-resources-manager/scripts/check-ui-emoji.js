#!/usr/bin/env node
/**
 * 全项目 UI Emoji 永久门禁（第 21 阶段 Round 2C 修复轮）
 *
 * 用法： node scripts/check-ui-emoji.js
 *
 * 作用：
 *   - 使用 AST（@babel/parser）扫描全部正式生产 .ts/.js 文件（不再限于
 *     src/configs/** 与 router/index.ts），以及 Vue SFC 的 <script>/<script setup>
 *     （@vue/compiler-sfc 提取，不手写截断）。
 *   - 扫描 Vue 模板（@vue/compiler-sfc 完整解析，注释/console 用等长空白屏蔽，
 *     行列映射精确到真实原文件）。
 *   - 至少识别：icon / emptyIcon / noResultsIcon / noPageDataIcon / actionIcon
 *     等字段；`icon: config.icon || 'Emoji'` 这类后备表达式（任何非 console、
 *     非注释字符串字面量都会命中）；实际用户可见的通知标题、DOM textContent
 *     等生产字符串。
 *   - 扫描四语言 locale JSON 可见字符串、configs JSON 图标字段。
 *   - 扫描 Electron / 全部生产 JS 用户可见字符串（排除 console.* 调试日志与注释）。
 *   - 扫描 public 用户可见 HTML（排除 console.* 调试日志字符串字面量）。
 *   - 扫描 CSS/SCSS content 属性值。
 *
 * 规则：
 *   - 正式 UI 不得出现 Emoji / 符号图标（含 HTML 实体 &#x...;）。
 *   - SFC / JSON / TS / JS 解析失败必须退出非 0，禁止静默跳过。
 *   - 排除 node_modules / dist / dist-electron / SaveData / Backups /
 *     deepseek-tasks/results / 测试临时目录。
 *   - 测试文件（src/tests）整体豁免：测试夹具保留 unknown/legacy Emoji 输入合法；
 *     正式生产代码不能被测试 allowlist 豁免。
 *   - console.* 调试日志与注释忽略；注释以等长空白屏蔽（保留换行），保证行列映射精确。
 *   - iconRegistry 的旧 Emoji→canonical 兼容映射以十六进制码点书写（如
 *     [[0x1F3AE], 'game']），源文件不包含任何字面 Emoji，AST 全量扫描天然通过，
 *     因此不需要任何豁免，也不对 iconRegistry.ts 建立文件级豁免。
 *   - allowlist 必须窄且有原因，禁止目录级豁免。
 *   - 本脚本不写文件、不修改代码。
 *
 * 本模块同时导出纯函数供 vitest 自测（内存字符串 / 临时目录）。
 */

'use strict'

const fs = require('fs')
const path = require('path')
const { parse: parseSfc } = require('@vue/compiler-sfc')
const babel = require('@babel/parser')

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/**
 * 与 Round 2A/2B 门禁一致的 Emoji/符号码点范围（含 Dingbat / 几何 / 箭头）。
 * 单一事实来源：EMOJI_RE 由 EMOJI_RANGES 派生，isEmojiCodePoint 也使用同一份范围，
 * 确保「字面字符」与「HTML 实体解码后的 code point」判定完全一致，避免两套范围漂移。
 */
const EMOJI_RANGES = [
  [0x1f000, 0x1faff],
  [0x2600, 0x27bf],
  [0x2300, 0x23ff],
  [0x2b00, 0x2bff],
  [0x25a0, 0x25ff],
  [0x2190, 0x21ff],
]

const EMOJI_RE = new RegExp(
  '[' + EMOJI_RANGES.map(([lo, hi]) => `\\u{${lo.toString(16)}}-\\u{${hi.toString(16)}}`).join('') + ']',
  'gu',
)

/** 判断 code point 是否落在 Emoji/符号范围内（与 EMOJI_RE 完全一致） */
function isEmojiCodePoint(cp) {
  if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff) return false
  for (const [lo, hi] of EMOJI_RANGES) {
    if (cp >= lo && cp <= hi) return true
  }
  return false
}

/** HTML 实体（十六进制），如 &#x1F5BC; */
const ENT_RE = /&#x[0-9A-Fa-f]{2,6};/g

/**
 * 解析单个 HTML 十六进制实体为 code point。
 * 返回 null 表示非法/畸形/超范围实体（必须安全处理，不得抛出未捕获异常）。
 * @param {string} entity 形如 '&#x2F;' 的实体文本
 * @returns {number|null}
 */
function parseHexEntity(entity) {
  if (typeof entity !== 'string' || !/^&#x[0-9A-Fa-f]{2,6};$/.test(entity)) return null
  const cp = parseInt(entity.slice(3, -1), 16)
  if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff) return null
  // 代理区（0xD800–0xDFFF）不是合法独立 code point，且绝不落在 Emoji 范围
  if (cp >= 0xd800 && cp <= 0xdfff) return null
  return cp
}

/**
 * 扫描单个文本中的所有 Emoji/符号字符命中。
 * - 字面 Emoji/符号字符（EMOJI_RE）。
 * - HTML 十六进制实体（ENT_RE）：仅当解码后的 code point 落在 EMOJI_RANGES 才报告；
 *   普通实体（如 &#x2F;、&#x3D;、字母/数字/标点）不报告。
 * 返回项兼容 matchAll 的 { 0: 命中文本, index: 起始 offset }。
 */
function matchAllEmoji(text) {
  const out = []
  for (const m of text.matchAll(EMOJI_RE)) {
    out.push({ 0: m[0], index: m.index })
  }
  for (const m of text.matchAll(ENT_RE)) {
    const cp = parseHexEntity(m[0])
    if (cp !== null && isEmojiCodePoint(cp)) {
      out.push({ 0: m[0], index: m.index })
    }
  }
  out.sort((a, b) => a.index - b.index)
  return out
}

/** HTML 注释 */
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g

/** CSS/SCSS/JS 块注释 */
const BLOCK_COMMENT_RE = /\/\*[\s\S]*?\*\//g

/** console.* 字符串字面量（模板内联表达式中的调试日志，不渲染为 UI） */
const CONSOLE_STRING_RE = /console\.(log|warn|error|info|debug)\(\s*['"][^'"]*['"]/g

/** 图标字段名（含大小写与前后缀），用于 JSON/TS 配置图标字段检查 */
const ICON_FIELD_RE = /(^|[^A-Za-z])(icon|emptyIcon|noResultsIcon|noPageDataIcon|actionIcon)([^A-Za-z]|$)/i

const CONSOLE_NAMES = new Set(['log', 'warn', 'error', 'info', 'debug'])

/** 门禁需要扫描的扩展名（runGate 实际处理的文件类别） */
const SCAN_TS_JS_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])

// ---------------------------------------------------------------------------
// 扫描范围
// ---------------------------------------------------------------------------

/** 项目根（默认 cwd；测试可注入临时目录） */
function projectRoot(override) {
  return override || process.cwd()
}

/** 需要整体排除的目录名（任意层级） */
const EXCLUDE_DIR_NAMES = new Set([
  'node_modules',
  'dist',
  'dist-electron',
  'SaveData',
  'Backups',
  '.git',
  '.claude',
])

/** 需要整体排除的路径前缀（相对项目根） */
const EXCLUDE_PATH_PREFIXES = [
  path.join('deepseek-tasks', 'results'),
  path.join('deepseek-tasks', 'tasks'),
  path.join('.grm-builds'),
]

/**
 * allowlist：集中定义、精确路径、用途明确。
 * 注意：src/tests 整体豁免（测试策略），这里只允许少量“非测试生产例外”，
 * 当前项目清理后应为空；保留机制以备未来确需字面 Emoji 的罕见合法场景。
 * 禁止使用目录通配或宽泛正则。
 */
const ALLOWLIST = [
  // { path: 'src/xxx/yyy.vue', reason: '示例（当前为空，禁止添加生产文件豁免）' },
]

// ---------------------------------------------------------------------------
// 窄边界：Prism vendor 生成 chunk（第三方依赖内部字符串）
// ---------------------------------------------------------------------------

const PRISM_VENDOR_CHUNK_RE = new RegExp('^help-site/assets/prism-vendor-[A-Za-z0-9_-]+\\.js$')

function isPrismVendorChunk(relPath) {
  const norm = String(relPath).replace(/\\/g, '/')
  return PRISM_VENDOR_CHUNK_RE.test(norm)
}

// ---------------------------------------------------------------------------
// 通用工具
// ---------------------------------------------------------------------------

function isExcluded(absPath, root) {
  const rel = path.relative(root, absPath)
  const parts = rel.split(path.sep)
  for (const seg of parts) {
    if (EXCLUDE_DIR_NAMES.has(seg)) return true
  }
  for (const prefix of EXCLUDE_PATH_PREFIXES) {
    if (rel === prefix || rel.startsWith(prefix + path.sep)) return true
  }
  return false
}

function isTestFile(absPath, root) {
  const rel = path.relative(root, absPath)
  return (
    rel.startsWith(path.join('src', 'tests') + path.sep) ||
    rel.startsWith('src/tests' + path.sep)
  )
}

function isAllowlisted(absPath, root) {
  const rel = path.relative(root, absPath).replace(/\\/g, '/')
  return ALLOWLIST.some((entry) => entry.path === rel)
}

/** 计算 text 中 offset 所在的行列（1 基） */
function lineColAt(text, offset) {
  let line = 1
  let col = 1
  const end = Math.max(0, Math.min(offset, text.length))
  for (let i = 0; i < end; i++) {
    if (text[i] === '\n') {
      line++
      col = 1
    } else {
      col++
    }
  }
  return { line, col }
}

/** 从文本中提取所有命中（含字符与位置），供上层报告 */
function findEmojiInText(text) {
  const out = []
  for (const m of matchAllEmoji(text)) {
    const pos = lineColAt(text, m.index)
    out.push({
      char: m[0],
      line: pos.line,
      col: pos.col,
      context: text.slice(Math.max(0, m.index - 12), m.index + 12).replace(/\n/g, ' '),
    })
  }
  return out
}

/**
 * 用等长空白替换所有匹配项（保留换行），保证行列映射精确。
 * 不能直接删除文本后沿用偏移量，否则多行注释前后的违规字符会映射到错误行列。
 */
function maskMatched(text, re) {
  return text.replace(re, (m) => {
    let out = ''
    for (const ch of m) out += ch === '\n' ? '\n' : ' '
    return out
  })
}

/** 屏蔽 HTML 注释 */
function maskHtmlComments(text) {
  return maskMatched(text, HTML_COMMENT_RE)
}

/** 屏蔽 CSS/JS 块注释 */
function maskBlockComments(text) {
  return maskMatched(text, BLOCK_COMMENT_RE)
}

/** 屏蔽 console.* 字符串字面量 */
function maskConsoleStringLiterals(text) {
  return maskMatched(text, CONSOLE_STRING_RE)
}

/** 给定屏蔽后的文本与命中，还原命中字符的偏移（屏蔽与原文等长） */
function offsetOfValue(val, hit) {
  let line = 1
  let col = 1
  for (let i = 0; i < val.length; i++) {
    if (line === hit.line && col === hit.col) return i
    if (val[i] === '\n') {
      line++
      col = 1
    } else {
      col++
    }
  }
  return 0
}

// 兼容旧导出：去掉注释（返回缩短文本）。内部扫描一律使用 maskMatched 等长屏蔽。
function stripHtmlComments(tpl) {
  return tpl.replace(HTML_COMMENT_RE, '')
}

function stripConsoleStringLiterals(tpl) {
  return tpl.replace(CONSOLE_STRING_RE, '')
}

// ---------------------------------------------------------------------------
// TS/JS AST 扫描（@babel/parser）
// ---------------------------------------------------------------------------

function isConsoleCall(node) {
  return (
    node &&
    node.type === 'CallExpression' &&
    node.callee &&
    node.callee.type === 'MemberExpression' &&
    node.callee.object &&
    node.callee.object.type === 'Identifier' &&
    node.callee.object.name === 'console' &&
    node.callee.property &&
    node.callee.property.type === 'Identifier' &&
    CONSOLE_NAMES.has(node.callee.property.name)
  )
}

/**
 * 收集 AST 中所有非 console、非注释字符串字面量。
 * - console.* 调用子树整体跳过。
 * - 注释不在 AST 字符串中，天然忽略。
 * - 所有数组元素（含多层嵌套）一律正常遍历，不做任何数组结构豁免。
 *   iconRegistry 兼容映射以十六进制码点书写，不含字面 Emoji，无需豁免。
 */
function collectNonConsoleStrings(ast) {
  const out = []
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'CallExpression' && isConsoleCall(node)) return
    if (node.type === 'StringLiteral') {
      // 优先使用 raw 文本（含转义），保证偏移与真实源码一致
      const raw = node.extra && typeof node.extra.raw === 'string' ? node.extra.raw : null
      const inner = raw ? raw.slice(1, -1) : node.value
      out.push({ value: inner, start: node.start + 1 })
    } else if (node.type === 'TemplateLiteral') {
      for (const q of node.quasis) {
        if (q.value && q.value.raw) {
          out.push({ value: q.value.raw, start: q.start, template: true })
        }
      }
    }
    for (const key of Object.keys(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'extra') continue
      const child = node[key]
      if (Array.isArray(child)) for (const c of child) walk(c)
      else if (child && typeof child === 'object') walk(child)
    }
  }
  walk(ast)
  return out
}

/** 解析 TS/JS（langHint: 'ts' | 'js' | 不提供则按扩展名推断） */
function parseJsSource(text, absPath, langHint) {
  const plugins = []
  const isTs =
    langHint === 'ts' ||
    (langHint !== 'js' && /\.(ts|tsx|mts)$/i.test(absPath || ''))
  if (isTs) plugins.push('typescript')
  if (/\.(tsx|jsx)$/i.test(absPath || '')) plugins.push('jsx')
  return babel.parse(text, { sourceType: 'unambiguous', plugins })
}

/**
 * 扫描单个 TS/JS 文本（或 Vue script 块内容）。
 * @param {string} text 源码文本
 * @param {string} absPath 文件绝对路径（用于相对路径与扩展名推断）
 * @param {string} root 项目根
 * @param {number} blockStart 内容在源文件中的起始 offset（.ts/.js 为 0，.vue script 为其 loc.start.offset）
 * @param {string} [langHint] 'ts' | 'js'
 */
function scanTsJsStrings(text, absPath, root, blockStart = 0, langHint) {
  const rel = path.relative(root, absPath).replace(/\\/g, '/')
  let ast
  try {
    ast = parseJsSource(text, absPath, langHint)
  } catch (e) {
    throw new Error(`[ui-emoji-gate] ${rel} JS/TS 解析失败: ${e.message.split('\n')[0]}`)
  }
  const violations = []
  for (const { value, start, template } of collectNonConsoleStrings(ast)) {
    // 模板字符串内嵌 console.* 调试日志（如 executeJavaScript(`console.log('🔍…')`)）
    // 不渲染为 UI，先等长屏蔽再扫描，行列映射不受影响。
    const masked = template ? maskConsoleStringLiterals(value) : value
    const hits = findEmojiInText(masked)
    if (hits.length) {
      for (const h of hits) {
        const relOffset = offsetOfValue(masked, h)
        const pos = lineColAt(text, (blockStart || 0) + (start || 0) + relOffset)
        violations.push({ file: rel, line: pos.line, col: pos.col, char: h.char, context: value.slice(0, 40) })
      }
    }
  }
  return violations
}

/** Electron 用户可见字符串扫描（与通用 TS/JS 扫描一致；保留导出供既有测试） */
function scanElectronJs(text, absPath, root) {
  return scanTsJsStrings(text, absPath, root, 0, 'js')
}

// ---------------------------------------------------------------------------
// Vue SFC 扫描（@vue/compiler-sfc 完整解析）
// ---------------------------------------------------------------------------

/**
 * 提取 SFC 模板完整内容。
 * - 解析错误一律抛错（必须失败，不跳过）。
 * - 无 <template> 段的渲染函数组件（如 AppIcon.vue 用 render 函数）是合法 Vue SFC，
 *   无模板可扫，返回 null（不视为违规）。
 */
function extractTemplateContent(source, filename) {
  const result = parseSfc(source, { filename })
  if (result.errors && result.errors.length > 0) {
    throw new Error(
      `[ui-emoji-gate] ${filename} SFC 解析错误: ${result.errors.map((e) => (e && e.message) || String(e)).join('; ')}`,
    )
  }
  const tpl = result.descriptor && result.descriptor.template
  if (!tpl || tpl.content.trim() === '') {
    return null
  }
  return {
    content: tpl.content,
    // 模板段在源文件中的起始 offset（用于把模板内命中映射回真实行列）
    startOffset: tpl.loc.start.offset,
  }
}

/**
 * 扫描单个 .vue 文件：返回 { file, line, col, char, context }[]。
 * - 模板段（HTML 注释与 console.* 日志以等长空白屏蔽，行列映射精确）
 * - <script> / <script setup>（AST 扫描全部非 console 字符串）
 * - <style> 段内的 CSS content 属性值（用户可见的伪元素图标，不得用 Emoji/符号冒充）
 * 解析失败一律抛错。
 */
function scanVueFile(source, absPath, root) {
  const rel = path.relative(root, absPath).replace(/\\/g, '/')
  const result = parseSfc(source, { filename: rel })
  if (result.errors && result.errors.length > 0) {
    throw new Error(
      `[ui-emoji-gate] ${rel} SFC 解析错误: ${result.errors.map((e) => (e && e.message) || String(e)).join('; ')}`,
    )
  }
  const d = result.descriptor
  const violations = []

  // 1. 模板
  if (d.template && d.template.content.trim() !== '') {
    const content = d.template.content
    const startOffset = d.template.loc.start.offset
    const masked = maskConsoleStringLiterals(maskHtmlComments(content))
    const hits = findEmojiInText(masked)
    const contentStart = source.indexOf(content, startOffset)
    const base = contentStart >= 0 ? contentStart : startOffset
    for (const h of hits) {
      const srcOffset = base + offsetOfValue(masked, h)
      const pos = lineColAt(source, srcOffset)
      violations.push({ file: rel, line: pos.line, col: pos.col, char: h.char, context: h.context })
    }
  }

  // 2. script / script setup（AST 扫描）
  for (const blk of [d.script, d.scriptSetup]) {
    if (!blk) continue
    const langHint = blk.lang === 'ts' ? 'ts' : 'js'
    violations.push(...scanTsJsStrings(blk.content, absPath, root, blk.loc.start.offset, langHint))
  }

  // 3. <style> 段 CSS content 属性
  for (const style of d.styles || []) {
    const content = style.content
    const startOffset = style.loc.start.offset
    const masked = maskBlockComments(content)
    const re = /content\s*:\s*["']([^"']*)["']/g
    let m
    while ((m = re.exec(masked)) !== null) {
      const value = m[1]
      const hits = findEmojiInText(value)
      if (hits.length) {
        const styleStart = source.indexOf(content, startOffset)
        const base = styleStart >= 0 ? styleStart : startOffset
        for (const h of hits) {
          const srcOffset = base + m.index + m[0].indexOf(value) + offsetOfValue(value, h)
          const pos = lineColAt(source, srcOffset)
          violations.push({ file: rel, line: pos.line, col: pos.col, char: h.char, context: value.slice(0, 40) })
        }
      }
    }
  }

  return violations
}

// ---------------------------------------------------------------------------
// 正式图标配置字段扫描（JSON）
// ---------------------------------------------------------------------------

/**
 * 递归遍历 JSON 值，收集“键名匹配图标字段”的字符串值。
 */
function collectIconFieldStrings(node, key) {
  const out = []
  if (Array.isArray(node)) {
    for (const item of node) out.push(...collectIconFieldStrings(item, key))
  } else if (node && typeof node === 'object') {
    for (const k of Object.keys(node)) {
      const v = node[k]
      if (typeof v === 'string' && ICON_FIELD_RE.test(k)) out.push(v)
      else out.push(...collectIconFieldStrings(v, k))
    }
  }
  return out
}

/** 扫描 JSON 配置中的图标字段（解析失败必须抛错） */
function scanJsonIconFields(text, absPath, root) {
  let data
  try {
    data = JSON.parse(text)
  } catch (e) {
    throw new Error(`[ui-emoji-gate] ${path.relative(root, absPath)} JSON 解析失败: ${e.message}`)
  }
  const rel = path.relative(root, absPath).replace(/\\/g, '/')
  const violations = []
  for (const val of collectIconFieldStrings(data, null)) {
    for (const h of findEmojiInText(val)) {
      // 在整文件文本中定位该值，用于行列
      const idx = text.indexOf(val)
      const pos = idx >= 0 ? lineColAt(text, idx + offsetOfValue(val, h)) : { line: 0, col: 0 }
      violations.push({ file: rel, line: pos.line, col: pos.col, char: h.char, context: val })
    }
  }
  return violations
}

// ---------------------------------------------------------------------------
// locale JSON 可见字符串扫描
// ---------------------------------------------------------------------------

/** 收集 JSON 中全部叶子字符串值 */
function collectAllStrings(node, keyPath, out) {
  if (typeof node === 'string') {
    out.push({ value: node, keyPath })
  } else if (Array.isArray(node)) {
    node.forEach((v, i) => collectAllStrings(v, `${keyPath}[${i}]`, out))
  } else if (node && typeof node === 'object') {
    for (const k of Object.keys(node)) {
      collectAllStrings(node[k], keyPath ? `${keyPath}.${k}` : k, out)
    }
  }
}

function scanLocaleJson(text, absPath, root) {
  let data
  try {
    data = JSON.parse(text)
  } catch (e) {
    throw new Error(`[ui-emoji-gate] ${path.relative(root, absPath)} JSON 解析失败: ${e.message}`)
  }
  const rel = path.relative(root, absPath).replace(/\\/g, '/')
  const violations = []
  const strings = []
  collectAllStrings(data, '', strings)
  for (const { value, keyPath } of strings) {
    const hits = findEmojiInText(value)
    if (hits.length) {
      for (const h of hits) {
        const idx = text.indexOf(value)
        const pos = idx >= 0 ? lineColAt(text, idx + offsetOfValue(value, h)) : { line: 0, col: 0 }
        violations.push({
          file: rel,
          line: pos.line,
          col: pos.col,
          char: h.char,
          context: `${keyPath} = ${value}`,
        })
      }
    }
  }
  return violations
}

// ---------------------------------------------------------------------------
// public HTML 用户可见内容扫描
// ---------------------------------------------------------------------------

function scanPublicHtml(text, absPath, root) {
  const rel = path.relative(root, absPath).replace(/\\/g, '/')
  const masked = maskConsoleStringLiterals(maskHtmlComments(text))
  const hits = findEmojiInText(masked)
  return hits.map((h) => {
    const srcOffset = offsetOfValue(masked, h)
    const pos = lineColAt(text, srcOffset)
    return { file: rel, line: pos.line, col: pos.col, char: h.char, context: h.context }
  })
}

// ---------------------------------------------------------------------------
// CSS/SCSS content 属性扫描
// ---------------------------------------------------------------------------

/** 扫描 CSS/SCSS 的 content: 属性值（跳过注释块），content 内出现 Emoji 视为违规 */
function scanCssContent(text, absPath, root) {
  const rel = path.relative(root, absPath).replace(/\\/g, '/')
  const violations = []
  // 等长屏蔽注释块，保证行列映射精确
  const masked = maskBlockComments(text)
  const re = /content\s*:\s*["']([^"']*)["']/g
  let m
  while ((m = re.exec(masked)) !== null) {
    const value = m[1]
    const hits = findEmojiInText(value)
    if (hits.length) {
      for (const h of hits) {
        const srcOffset = m.index + m[0].indexOf(value) + offsetOfValue(value, h)
        const pos = lineColAt(text, srcOffset)
        violations.push({ file: rel, line: pos.line, col: pos.col, char: h.char, context: value.slice(0, 40) })
      }
    }
  }
  return violations
}

// ---------------------------------------------------------------------------
// 目录遍历与聚合
// ---------------------------------------------------------------------------

function walk(dir, out) {
  let entries
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const ent of entries) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) walk(p, out)
    else out.push(p)
  }
}

/** 门禁实际会扫描的文件（相对路径列表），供回归测试断言扫描范围不缩小 */
function listScannedFiles(opts = {}) {
  const root = projectRoot(opts.root)
  const files = []
  walk(root, files)
  const out = []
  for (const f of files) {
    if (isExcluded(f, root) || isTestFile(f, root) || isAllowlisted(f, root)) continue
    const ext = path.extname(f)
    const rel = path.relative(root, f).replace(/\\/g, '/')
    if (isPrismVendorChunk(rel)) continue
    if (ext === '.vue') out.push(rel)
    else if (SCAN_TS_JS_EXTS.has(ext)) out.push(rel)
    else if (ext === '.json' && (rel.startsWith('configs/') || rel.startsWith('src/locales/'))) out.push(rel)
    else if (ext === '.html' && (rel.startsWith('public/') || rel === 'help-site/index.html')) out.push(rel)
    else if ((ext === '.css' || ext === '.scss') && rel.startsWith('src/styles/')) out.push(rel)
  }
  return out
}

/**
 * 核心入口：扫描整个项目。
 * @param {object} opts
 * @param {string} [opts.root] 项目根（测试可注入临时目录）
 * @returns {{ violations: object[], errors: string[], pass: boolean }}
 */
function runGate(opts = {}) {
  const root = projectRoot(opts.root)
  const violations = []
  const errors = []

  const files = []
  walk(root, files)

  for (const f of files) {
    if (isExcluded(f, root) || isTestFile(f, root) || isAllowlisted(f, root)) continue
    const ext = path.extname(f)
    const rel = path.relative(root, f).replace(/\\/g, '/')
    if (isPrismVendorChunk(rel)) continue
    try {
      if (ext === '.vue') {
        violations.push(...scanVueFile(fs.readFileSync(f, 'utf8'), f, root))
      } else if (SCAN_TS_JS_EXTS.has(ext)) {
        violations.push(...scanTsJsStrings(fs.readFileSync(f, 'utf8'), f, root))
      } else if (ext === '.json') {
        const text = fs.readFileSync(f, 'utf8')
        if (rel.startsWith('configs/')) violations.push(...scanJsonIconFields(text, f, root))
        else if (rel.startsWith('src/locales/')) violations.push(...scanLocaleJson(text, f, root))
      } else if (ext === '.html' && (rel.startsWith('public/') || rel === 'help-site/index.html')) {
        violations.push(...scanPublicHtml(fs.readFileSync(f, 'utf8'), f, root))
      } else if ((ext === '.css' || ext === '.scss') && rel.startsWith('src/styles/')) {
        violations.push(...scanCssContent(fs.readFileSync(f, 'utf8'), f, root))
      }
    } catch (e) {
      // 文件在扫描期间被并发删除（walk 收集路径后文件消失）：跳过，不视为解析错误
      if (e && e.code === 'ENOENT') continue
      errors.push(e.message)
    }
  }

  return { violations, errors, pass: violations.length === 0 && errors.length === 0 }
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function formatViolation(v) {
  return `  ${v.file}:${v.line}:${v.col}  字符 ${JSON.stringify(v.char)}  上下文: ${v.context}`
}

function main(argv) {
  const { violations, errors, pass } = runGate()
  let exitCode = 0
  if (violations.length) {
    console.error(`[ui-emoji-gate] 发现 ${violations.length} 处 UI Emoji/符号违规:`)
    for (const v of violations) console.error(formatViolation(v))
    exitCode = 1
  }
  if (errors.length) {
    console.error(`[ui-emoji-gate] ${errors.length} 个解析/扫描错误（必须修复，不允许跳过）:`)
    for (const e of errors) console.error('  ' + e)
    exitCode = 1
  }
  if (exitCode === 0) {
    console.log('[ui-emoji-gate] 通过：正式 UI 无 Emoji/符号图标。')
  }
  process.exit(exitCode)
}

if (require.main === module) {
  main(process.argv.slice(2))
}

// ---------------------------------------------------------------------------
// 导出纯函数（供 vitest 自测）
// ---------------------------------------------------------------------------

module.exports = {
  EMOJI_RE,
  EMOJI_RANGES,
  isEmojiCodePoint,
  ENT_RE,
  parseHexEntity,
  PRISM_VENDOR_CHUNK_RE,
  isPrismVendorChunk,
  matchAllEmoji,
  findEmojiInText,
  lineColAt,
  extractTemplateContent,
  stripHtmlComments,
  stripConsoleStringLiterals,
  scanVueFile,
  scanJsonIconFields,
  scanTsIconFields: scanTsJsStrings, // 兼容旧导出（旧调用方是 TS 图标字段扫描；现统一为 AST 全量）
  scanTsJsStrings,
  scanLocaleJson,
  scanElectronJs,
  scanPublicHtml,
  scanCssContent,
  collectIconFieldStrings,
  collectNonConsoleStrings,
  isExcluded,
  isTestFile,
  isAllowlisted,
  listScannedFiles,
  runGate,
  ALLOWLIST,
}
