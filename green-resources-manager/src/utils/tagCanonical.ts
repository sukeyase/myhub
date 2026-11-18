/**
 * 前端 Tag 规范化（Phase 17 Round 3 修复）
 *
 * 与后端 electron/utils/tag-normalization.js 的 canonicalizeTag 管线逐字一致：
 *   typeof !== 'string' → null；NFC；trim；C0/C1 控制字符 → null；
 *   超 100 code point → null；连续空白折叠；ASCII 段全角→半角；ASCII 小写；空 → null。
 *
 * 为什么不在浏览器直接 import electron 的 CJS：
 *   - tsconfig include 仅 src/**，且 allowJs 未开启——导入无类型声明的 electron JS
 *     会产生新的 tsc 错误（违反"本轮不新增错误"）；
 *   - 生产 vite build 对源码目录外的 CJS 依赖存在 interop 风险。
 *
 * 防漂移：src/tests/tag-canonical-consistency.spec.ts 用同一批夹具同时喂
 * 本模块与后端 tag-normalization.js，断言输出完全一致。
 */

export const MAX_TAG_CODE_POINTS = 100

/** 判断字符串是否含 C0 (U+0000–U+001F) 或 C1 (U+007F–U+009F) 控制字符。 */
export function hasControlChar(s: string): boolean {
  for (const ch of s) {
    const cp = ch.codePointAt(0)!
    if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) return true
  }
  return false
}

/** 连续空白 → 单个 U+0020（与后端同语义） */
function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ')
}

/** ASCII 段全角 → 半角（U+FF01–U+FF5E → U+0021–U+007E；U+3000 → U+0020） */
function fullWidthToHalfWidthAscii(s: string): string {
  return s.replace(/[！-～　]/g, (ch) => {
    const cp = ch.codePointAt(0)!
    if (cp === 0x3000) return ' '
    return String.fromCharCode(cp - 0xfee0)
  })
}

/** 仅 ASCII 段 [A-Z] → [a-z]（非 ASCII 不折叠） */
function asciiLowercase(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase())
}

export interface TagEntry {
  tagDisplay: string
  tagCanonical: string
}

/**
 * 单 Tag 规范化管线（与后端 canonicalizeTag 完全一致）。
 * @returns {TagEntry | null} 非法输入返回 null
 */
export function canonicalizeTag(raw: unknown): TagEntry | null {
  if (typeof raw !== 'string') return null

  const normalized = raw.normalize('NFC').trim()
  if (hasControlChar(normalized)) return null
  if (Array.from(normalized).length > MAX_TAG_CODE_POINTS) return null
  if (normalized.length === 0) return null

  const tagDisplay = normalized
  const tagCanonical = asciiLowercase(fullWidthToHalfWidthAscii(collapseWhitespace(normalized)))
  if (tagCanonical.length === 0) return null

  return { tagDisplay, tagCanonical }
}

/** 批量处理（与后端 processTagsList 一致）：非法项跳过并计数 */
export function processTagsList(tags: unknown): { entries: TagEntry[]; skipped: number } {
  const entries: TagEntry[] = []
  let skipped = 0
  if (Array.isArray(tags)) {
    for (const t of tags) {
      const c = canonicalizeTag(t)
      if (c) entries.push(c)
      else skipped += 1
    }
  }
  return { entries, skipped }
}

/** 从 display 集合计算 canonical 集合（冲突消解/去重用） */
export function canonicalKey(tag: string): string | null {
  const c = canonicalizeTag(tag)
  return c ? c.tagCanonical : null
}
