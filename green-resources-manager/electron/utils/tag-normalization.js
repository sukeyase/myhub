/**
 * Tag 规范化（Phase 17 基础层）
 *
 * canonicalizeTag(raw) 对单个原始 tag 值执行 v4 设计 §2.2 管线：
 *
 *   1. typeof raw !== 'string' → null（object/array/number/boolean/null/undefined 一律拒绝，
 *      绝不通过 String(raw) 产生 "[object Object]"、数组逗号串或数字伪 Tag）
 *   2. NFC 规范化
 *   3. trim
 *   4. 含 C0/C1 控制字符 → null
 *   5. 超过 100 个 code point（非 UTF-16 length）→ null
 *   6. 连续空白折叠为单个 U+0020
 *   7. ASCII 段全角 → 半角（U+FF01–U+FF5E → U+0021–U+007E；U+3000 → U+0020）
 *   8. ASCII 小写（仅 [A-Z]→[a-z]，不对非 ASCII 折叠）
 *   9. 空 → null
 *
 * 双值保有：
 *   - tagDisplay  ：用户原串（NFC + trim 后），用于 UI 展示与 URL query；
 *   - tagCanonical：完整管线后的精确匹配/索引用值。
 *
 * 同一 tagCanonical 的主键去重由资源索引表（PRIMARY KEY 含 tagCanonical）保证，
 * 保留首个 tagDisplay。
 */

const MAX_TAG_LENGTH = 100

/** 判断字符串是否含 C0 (U+0000–U+001F) 或 C1 (U+007F–U+009F) 控制字符。 */
function hasControlChar(s) {
  for (const ch of s) {
    const cp = ch.codePointAt(0)
    if (cp <= 0x1F || (cp >= 0x7F && cp <= 0x9F)) return true
  }
  return false
}

/** 连续空白 → 单个 U+0020。JS \s 包含 U+3000 等 Unicode 空白； */
/** C0/C1 控制字符（含 \t\n\r\f\v）已在步骤 4 被拒绝，此处只折叠普通空白。 */
function collapseWhitespace(s) {
  return s.replace(/\s+/g, ' ')
}

/**
 * ASCII 段全角 → 半角。
 * U+FF01–U+FF5E 减去 0xFEE0 得到 U+0021–U+007E；U+3000 → U+0020。
 * 非 ASCII 段字符原样保留（NFKC 不做，避免误合并不同语义码位）。
 */
function fullWidthToHalfWidthAscii(s) {
  return s.replace(/[！-～　]/g, (ch) => {
    const cp = ch.codePointAt(0)
    if (cp === 0x3000) return ' '
    return String.fromCharCode(cp - 0xFEE0)
  })
}

/** 仅对 ASCII 段 [A-Z] → [a-z]。非 ASCII 大小写不折叠。 */
function asciiLowercase(s) {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase())
}

/**
 * 单 Tag 规范化管线。
 * @param {unknown} raw
 * @returns {{ tagDisplay: string, tagCanonical: string } | null}
 */
function canonicalizeTag(raw) {
  if (typeof raw !== 'string') return null

  const normalized = raw.normalize('NFC').trim()

  // 含 C0/C1 控制字符 → null
  if (hasControlChar(normalized)) return null

  // 超过 100 个 code point → null（Array.from 按码点计数，emoji 代理对计 1）
  if (Array.from(normalized).length > MAX_TAG_LENGTH) return null

  if (normalized.length === 0) return null

  const tagDisplay = normalized
  const tagCanonical = asciiLowercase(fullWidthToHalfWidthAscii(collapseWhitespace(normalized)))

  if (tagCanonical.length === 0) return null

  return { tagDisplay, tagCanonical }
}

/**
 * 批量处理 tags 数组（迁移回填与写路径同步共用）：
 * 逐项过 canonicalizeTag，非法项（非字符串/超长/控制字符/空）仅跳过并计数，
 * 合法字符串仍正常返回。绝不修改原始数组。
 *
 * @param {unknown[]} tags
 * @returns {{ entries: Array<{ tagDisplay: string, tagCanonical: string }>, skipped: number }}
 */
function processTagsList(tags) {
  const entries = []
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

module.exports = {
  MAX_TAG_LENGTH,
  hasControlChar,
  canonicalizeTag,
  processTagsList,
  collapseWhitespace,
  fullWidthToHalfWidthAscii,
  asciiLowercase,
}
