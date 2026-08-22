/**
 * 第 21 阶段 Round 2A — 局部门禁（非全站 emoji-ui-gate）
 *
 * 仅约束本轮改动范围：
 * 1. App.vue 接入模板不再直接渲染 Emoji 图标（nav / footer / 批量导入 / 关闭按钮 / 箭头）
 * 2. 新增生产代码（AppIcon.vue / iconRegistry.ts / icon-data.json / src/assets/icons/*.svg）
 *    不含字面 Emoji
 * 3. 测试 fixture 中的 Emoji 属白名单豁免（不在扫描范围）
 *
 * 全站 Emoji 门禁（scripts/check-ui-emoji.js + allowlist）属于 Round 2C，本轮不建立。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

// 与 filterEmoji 一致的 Emoji/符号码点范围（含 Dingbat / 几何 / 箭头）
const EMOJI_RE =
  /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2300}-\u{23FF}\u{2B50}\u{2B55}\u{2764}\u{2702}-\u{27B0}\u{1F000}-\u{1F02F}\u{1F0A0}-\u{1F0FF}\u{1F100}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{25A0}-\u{25FF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}]/gu

function findEmoji(s: string): string[] {
  const hits: string[] = []
  for (const m of s.matchAll(EMOJI_RE)) hits.push(m[0])
  return hits
}

const NEW_FILES = [
  'src/components/common/AppIcon.vue',
  'src/utils/iconRegistry.ts',
  'src/assets/icons/icon-data.json',
]

describe('Round 2A 局部门禁', () => {
  it('App.vue 接入模板不再直接渲染 Emoji 图标', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/App.vue'), 'utf8')
    const tpl = src.slice(src.indexOf('<template>'), src.indexOf('</template>'))
    const hits = findEmoji(tpl)
    expect(hits, `App.vue 模板含 Emoji: ${hits.join(',')}`).toEqual([])
    // 不再出现「直接输出 item.icon / child.icon」的旧写法
    expect(tpl).not.toMatch(/\{\{\s*item\.icon\s*\}\}/)
    expect(tpl).not.toMatch(/\{\{\s*child\.icon\s*\}\}/)
  })

  it('新增生产代码不含字面 Emoji（AppIcon / iconRegistry / icon-data.json）', () => {
    for (const file of NEW_FILES) {
      const src = readFileSync(resolve(process.cwd(), file), 'utf8')
      const hits = findEmoji(src)
      expect(hits, `${file} 含 Emoji: ${hits.join(',')}`).toEqual([])
    }
  })

  it('新增 SVG 文件不含字面 Emoji', () => {
    const iconDir = resolve(process.cwd(), 'src/assets/icons')
    const svgs = readdirSync(iconDir).filter((f) => f.endsWith('.svg'))
    expect(svgs.length).toBeGreaterThanOrEqual(46)
    for (const f of svgs) {
      const svg = readFileSync(resolve(iconDir, f), 'utf8')
      const hits = findEmoji(svg)
      expect(hits, `${f} 含 Emoji: ${hits.join(',')}`).toEqual([])
    }
  })
})
