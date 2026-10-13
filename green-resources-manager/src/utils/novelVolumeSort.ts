/**
 * 第 20 阶段 Round 4 — 卷号自然排序工具（v7 §十三）
 *
 * 独立工具文件，不把解析逻辑塞进 Vue 组件。
 *
 * 规则（写死）：
 * 1. 支持阿拉伯数字：1 / 2 / 10 / Vol.2 / 第3卷
 * 2. 支持常见中文数字：一 / 二 / 十 / 十一 / 二十 / 二十一
 * 3. 有效卷号排在最前，按数值升序
 * 4. 相同卷号用 localeCompare(a, b, undefined, { numeric: true }) 兜底
 * 5. “番外”排在有效卷之后（含“番外/番外篇”等）
 * 6. 空卷号排在番外之后
 * 7. 无法区分时：createdAt ASC → id ASC
 * 8. 排序稳定（全字段兜底后确定性）
 * 9. 不直接修改输入数组
 */

/** 中文数字字面量 */
const CHINESE_DIGITS: Record<string, number> = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}

/** 中文数字节位 */
const CHINESE_SECTIONS: Record<string, number> = {
  十: 10,
  百: 100,
  千: 1000,
}

/**
 * 中文数字串 → 数值。
 * 支持：一(1) 二(2) 十(10) 十一(11) 二十(20) 二十一(21) 一百零五(105)…
 * 非法输入返回 null。
 */
export function parseChineseNumber(value: string): number | null {
  if (typeof value !== 'string' || value.length === 0) return null
  let total = 0
  let current = 0
  let sawDigit = false
  for (const ch of value) {
    if (ch === '零') {
      sawDigit = true
      continue
    }
    const digit = CHINESE_DIGITS[ch]
    if (digit !== undefined) {
      current += digit
      sawDigit = true
      continue
    }
    const section = CHINESE_SECTIONS[ch]
    if (section !== undefined) {
      if (current === 0) current = 1
      total += current * section
      current = 0
      sawDigit = true
      continue
    }
    return null // 非法字符
  }
  if (!sawDigit) return null
  return total + current
}

/** 从卷号字符串解析数值；解析失败返回 null（含空值） */
export function parseVolume(value: string | null | undefined): number | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  // 阿拉伯数字：首个数字序列（Vol.2 → 2，第3卷 → 3）
  const arabic = trimmed.match(/\d+/)
  if (arabic) {
    const n = Number.parseInt(arabic[0], 10)
    if (Number.isFinite(n)) return n
  }
  // 中文数字：首个中文数字段
  const chinese = trimmed.match(/[一二两三四五六七八九十百千零]+/)
  if (chinese) {
    const n = parseChineseNumber(chinese[0])
    if (n !== null) return n
  }
  return null
}

/** 是否“番外”类卷号（含“番外”字样） */
export function isFanWaiVolume(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.includes('番外')
}

/** 卷分组：0=有效数值卷（升序） → 1=番外 → 2=空/其他 */
function volumeGroup(value: string): { group: 0 | 1 | 2; num: number | null } {
  if (typeof value !== 'string' || value.trim() === '') return { group: 2, num: null }
  if (isFanWaiVolume(value)) return { group: 1, num: null }
  const num = parseVolume(value)
  if (num !== null) return { group: 0, num }
  return { group: 2, num: null }
}

/** 相同卷号兜底比较：localeCompare(…, { numeric: true }) */
export function compareVolumeStrings(a: string, b: string): number {
  const sa = typeof a === 'string' ? a : ''
  const sb = typeof b === 'string' ? b : ''
  return sa.localeCompare(sb, undefined, { numeric: true })
}

/** 排序访问器（从资源实例提取字段） */
export interface VolumeSortAccessors<T> {
  getVolume: (item: T) => string | null | undefined
  getCreatedAt: (item: T) => string | null | undefined
  getId: (item: T) => string
}

/**
 * 卷号自然排序（稳定、不修改输入数组）。
 * 有效卷号按数值升序；番外居中；空卷号最后；兜底 createdAt → id。
 */
export function sortResourcesByVolume<T>(
  items: readonly T[],
  accessors: VolumeSortAccessors<T>
): T[] {
  const { getVolume, getCreatedAt, getId } = accessors
  return [...items].sort((a, b) => {
    const va = getVolume(a)
    const vb = getVolume(b)
    const sa = typeof va === 'string' ? va : ''
    const sb = typeof vb === 'string' ? vb : ''
    const ga = volumeGroup(sa)
    const gb = volumeGroup(sb)
    if (ga.group !== gb.group) return ga.group - gb.group
    if (ga.group === 0 && gb.group === 0) {
      if (ga.num !== gb.num) return (ga.num ?? 0) - (gb.num ?? 0)
    }
    const byText = compareVolumeStrings(sa, sb)
    if (byText !== 0) return byText
    const ta = getCreatedAt(a)
    const tb = getCreatedAt(b)
    const sTa = typeof ta === 'string' ? ta : ''
    const sTb = typeof tb === 'string' ? tb : ''
    if (sTa !== sTb) return sTa < sTb ? -1 : 1
    const ia = getId(a)
    const ib = getId(b)
    return ia < ib ? -1 : ia > ib ? 1 : 0
  })
}
