/**
 * 第 21 阶段 Round 2B — 局部门禁（本轮修改的生产文件）
 *
 * 模板段通过 @vue/compiler-sfc 的 parse() 提取完整 <template> 内容
 * （不是 indexOf/手写标签截取，避免嵌套 <template v-for>/<template v-if>
 * 在第一个结束标签处截断导致后半段漏扫）。
 *
 * 规则：
 * - 仅扫描 <template> 段（不扫描 console.log / 注释 / 测试夹具）
 * - 可排除 HTML 注释，但不得排除真实渲染节点、插值或嵌套 template
 * - 编译解析错误必须使测试失败，不能安全跳过
 * - configs/pages/*.json 与 src/configs/resources/*.ts 的 icon 字段
 *
 * 全站门禁（Round 2C）不在此建立。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from '@vue/compiler-sfc'

const EMOJI_RE =
  /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B00}-\u{2BFF}\u{25A0}-\u{25FF}\u{2190}-\u{21FF}\u{2E00}-\u{2E7F}]/gu
const ENT_RE = /&#x[0-9A-Fa-f]{2,6};/g

/**
 * 用 @vue/compiler-sfc 提取模板内容。文件缺少模板或解析失败都会抛错（必须失败，不跳过）。
 */
export function extractTemplateContent(source: string, filename: string): string {
  const result = parse(source, { filename })
  const tpl = result.descriptor.template
  if (!tpl || tpl.content.trim() === '') {
    throw new Error(`[round2b-gate] ${filename} 缺少可解析的 <template> 段`)
  }
  if (result.errors && result.errors.length > 0) {
    throw new Error(`[round2b-gate] ${filename} SFC 解析错误: ${result.errors.map((e) => (e as Error).message).join('; ')}`)
  }
  return tpl.content
}

/** 移除 HTML 注释（注释中的箭头/Emoji 不渲染，属文档内容，不误报） */
export function stripHtmlComments(tpl: string): string {
  return tpl.replace(/<!--[\s\S]*?-->/g, '')
}

/** 移除 console.* 字符串字面量（模板内联表达式中的调试日志，不渲染为 UI） */
export function stripConsoleStringLiterals(tpl: string): string {
  return tpl
    .replace(/console\.(log|warn|error|info|debug)\(\s*'[^']*'/g, '')
    .replace(/console\.(log|warn|error|info|debug)\(\s*"[^"]*"/g, '')
}

/** 扫描模板内容中的 Emoji/符号（排除注释与 console 调试日志） */
export function scanTemplate(tpl: string): string[] {
  const stripped = stripConsoleStringLiterals(stripHtmlComments(tpl))
  return [...stripped.matchAll(EMOJI_RE)].map((m) => m[0]).concat([...stripped.matchAll(ENT_RE)].map((m) => m[0]))
}

// 本轮修改的 .vue 生产文件（含共同组件与 fun-ui 右键菜单）
const MODIFIED_VUE = [
  'src/pages/SearchView.vue',
  'src/pages/FavoritesView.vue',
  'src/pages/CategoryCenterView.vue',
  'src/pages/SettingsView.vue',
  'src/components/MediaCard.vue',
  'src/components/DetailPanel.vue',
  'src/components/GenericResourceView.vue',
  'src/components/GlobalAudioPlayer.vue',
  'src/components/BatchImportDialog.vue',
  'src/components/BaseView.vue',
  'src/components/Toolbar.vue',
  'src/components/FilterSidebar.vue',
  'src/components/ContextMenu.vue',
  'src/components/home/ResourceCard.vue',
  'src/components/category/CategoryDeleteConfirmDialog.vue',
  'src/components/category/CategoryEditDialog.vue',
  'src/components/category/CategoryPickerDialog.vue',
  'src/fun-ui/feedback/ContextMenu/FunContextMenu.vue',
]

function findEmoji(s: string): string[] {
  return [...s.matchAll(EMOJI_RE)].map((m) => m[0]).concat([...s.matchAll(ENT_RE)].map((m) => m[0]))
}

describe('Round 2B 门禁自测（扫描器本身）', () => {
  it('嵌套 <template v-for> 之后的 Emoji 能被发现（不因截断漏检）', () => {
    const src = [
      '<template>',
      '<div class="x">',
      '  <template v-for="i in [1,2]">',
      '    <p>{{ i }}</p>',
      '  </template>',
      '  <span class="after">📄 后置内容</span>', // 嵌套 template 结束之后
      '</div>',
      '</template>',
    ].join('\n')
    const tpl = extractTemplateContent(src, 'nested.vue')
    expect(tpl).toContain('📄') // 完整模板包含后置节点
    const hits = scanTemplate(tpl)
    expect(hits).toContain('📄')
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
    const hits = scanTemplate(extractTemplateContent(src, 'vif.vue'))
    // 匹配结果为基础码点（变体选择符 U+FE0F 不在扫描范围）
    expect(hits).toContain('🗑')
  })

  it('HTML 注释中的 Emoji 按既定规则忽略', () => {
    const src = '<template><div><!-- 🚀 注释说明 --><p>正文</p></div></template>'
    const hits = scanTemplate(extractTemplateContent(src, 'comment.vue'))
    expect(hits).toEqual([])
  })

  it('console.* 调试日志中的 Emoji 不误报（不渲染为 UI）', () => {
    const src = '<template><div class="x" @click="(e) => { console.log(\'📋 调试\', e) }"><p>正文</p></div></template>'
    const hits = scanTemplate(extractTemplateContent(src, 'console.vue'))
    expect(hits).toEqual([])
  })

  it('解析错误必须抛错（不得安全跳过）', () => {
    expect(() => extractTemplateContent('<template><div>未闭合', 'broken.vue')).toThrow()
  })
})

describe('Round 2B 局部门禁', () => {
  it('本轮修改的 .vue 生产文件模板段不含 Emoji/符号图标', () => {
    for (const file of MODIFIED_VUE) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      const tpl = extractTemplateContent(src, file)
      const hits = scanTemplate(tpl)
      expect(hits, `${file} 模板含 Emoji: ${hits.join(',')}`).toEqual([])
    }
  })

  it('iconRegistry / icon-data.json / SVG 不含字面 Emoji', () => {
    const files = [
      'src/utils/iconRegistry.ts',
      'src/assets/icons/icon-data.json',
    ]
    for (const f of files) {
      const hits = findEmoji(readFileSync(resolve(process.cwd(), f), 'utf8'))
      expect(hits, `${f} 含 Emoji: ${hits.join(',')}`).toEqual([])
    }
    const iconDir = resolve(process.cwd(), 'src/assets/icons')
    for (const f of readdirSync(iconDir).filter((x) => x.endsWith('.svg'))) {
      const hits = findEmoji(readFileSync(resolve(iconDir, f), 'utf8'))
      expect(hits, `${f} 含 Emoji: ${hits.join(',')}`).toEqual([])
    }
  })

  it('configs/pages/*.json 与 src/configs/resources/*.ts 的 icon 字段无 Emoji', () => {
    const emo = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}]/gu
    // pages JSON：扫描所有 icon 字段
    for (const f of readdirSync(resolve(process.cwd(), 'configs/pages')).filter((x) => x.endsWith('.json'))) {
      const text = readFileSync(resolve(process.cwd(), 'configs/pages', f), 'utf8')
      for (const m of text.matchAll(/"icon"\s*:\s*"([^"]*)"/g)) {
        expect(emo.test(m[1]), `${f} icon 字段含 Emoji: ${m[1]}`).toBe(false)
      }
    }
    // resources TS：跳过注释行
    for (const f of readdirSync(resolve(process.cwd(), 'src/configs/resources')).filter((x) => x.endsWith('.ts'))) {
      const text = readFileSync(resolve(process.cwd(), 'src/configs/resources', f), 'utf8')
      for (const line of text.split('\n')) {
        if (line.trimStart().startsWith('//')) continue
        if (/icon\s*:/.test(line) && emo.test(line)) {
          expect(false, `${f} icon 字段含 Emoji: ${line.trim()}`).toBe(true)
        }
      }
    }
  })

  it('不误报：AppIcon / FunContextMenu 中不包含 v-html 注入', () => {
    for (const f of ['src/components/common/AppIcon.vue', 'src/fun-ui/feedback/ContextMenu/FunContextMenu.vue']) {
      const src = readFileSync(resolve(process.cwd(), f), 'utf8')
      expect(src).not.toContain('v-html')
    }
  })

  it('新增 SVG 数量与注册表键一致', () => {
    const data = JSON.parse(readFileSync(resolve(process.cwd(), 'src/assets/icons/icon-data.json'), 'utf8'))
    const svgs = readdirSync(resolve(process.cwd(), 'src/assets/icons')).filter((x) => x.endsWith('.svg'))
    expect(svgs.length).toBe(Object.keys(data.icons).length)
    for (const key of Object.keys(data.icons)) {
      expect(existsSync(resolve(process.cwd(), 'src/assets/icons', `${key}.svg`)), `缺少 ${key}.svg`).toBe(true)
    }
  })
})
