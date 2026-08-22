/**
 * ============================================================================
 * 多文字编码引擎 (Text Encoding Engine) — 第 20 阶段 Round 1
 * ============================================================================
 *
 * 功能：字节级编码单元扫描、Big5 规范兼容层、统一解码基础函数与编码检测。
 *
 * 主要导出:
 * - scanEncodedUnits(buffer, encoding, options?)   字节级编码单元扫描器
 * - decodeEncodedUnits(units, buffer, encoding)    按扫描单元解码并构建三套映射
 * - decodeBuffer(buffer, encoding, options?)       整体解码（BOM 剥离 + fatal）
 * - normalizeEncodingName(name)                    编码别名归一化
 * - detectBom(buffer)                              前置 BOM 检测
 * - stripBom(buffer, encoding?)                    剥离前置 BOM
 * - detectEncoding(buffer, options?)               编码检测（v7 §四）
 * - BIG5_SPECIAL / SUPPORTED_ENCODINGS / EncodingError
 *
 * 设计约束（v7 报告 §2.1-2.4 / §四，写死）:
 * - 扫描器只做字节级判定，单趟 O(n)，绝不通过重新编码猜测字节偏移；
 * - 禁止对 legacy 编码文本做重编码求长度（静态断言测试：源码零处调用 Buffer 的
 *   byteLength 方法、零处使用 TextEncoder，保证不存在重编码路径）；
 * - Big5 四个特殊单元（0x8862/0x8864/0x88A3/0x88A5）永不交给 TextDecoder，
 *   扫描/构建阶段自解码为规范组合序列（codePointCount 扫描时确定为 2），
 *   同时兼容当前 Node 的 PUA 输出与未来已正确实现规范的运行时，无重复补偿；
 * - TextDecoder 一律 fatal:true + ignoreBOM:true（BOM 由 stripBom 统一处理）；
 * - 检测不依赖任何系统区域设置（无 locale API，字节与语言特征表全部写死）。
 * ============================================================================
 */
'use strict'

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 支持的编码白名单（归一化后的名字） */
const SUPPORTED_ENCODINGS = ['utf-8', 'utf-16le', 'utf-16be', 'gb18030', 'big5', 'shift_jis']

/**
 * Big5 规范兼容表（WHATWG 特判指针 1133/1135/1164/1166）。
 * 键 = 2 字节单元值（b0 << 8 | b1），值 = 规范组合序列（两个 BMP code point）。
 * 特殊单元在扫描时即标记，解码阶段自解码，永不进入 TextDecoder。
 */
const BIG5_SPECIAL = new Map([
  [0x8862, 'Ê̄'], // Ê + ̄ (U+00CA U+0304)
  [0x8864, 'Ê̌'], // Ê + ̌ (U+00CA U+030C)
  [0x88A3, 'ê̄'], // ê + ̄ (U+00EA U+0304)
  [0x88A5, 'ê̌'], // ê + ̌ (U+00EA U+030C)
])

/** 检测低置信度分差阈值（v7 §四：分差 < 8 低置信度） */
const LOW_CONFIDENCE_DIFF = 8

/** 预览默认长度（code point 数） */
const DEFAULT_PREVIEW_LENGTH = 200

// 语言特征字表（简体 / 繁体高频差异字，手工写死，不依赖系统区域设置）
const SIMPLIFIED_SIGNATURE =
  '这本书读语学国来时过们说见对开发会进图馆电话样种点现为后问题长经还应个与'
const TRADITIONAL_SIGNATURE =
  '這本書讀語學國來時過們說見對開發會進圖館電話樣種點現為後問題長經還應個與'

// ---------------------------------------------------------------------------
// 错误类型
// ---------------------------------------------------------------------------

/** 编码引擎错误：code 为 v7 §16.2 错误码子集（DECODE_FAILED / ENCODING_UNSUPPORTED / INVALID_INPUT / INTERNAL） */
class EncodingError extends Error {
  constructor(code, message) {
    super(`[${code}] ${message || code}`)
    this.name = 'EncodingError'
    this.code = code
  }
}

function createEncodingError(code, message) {
  return new EncodingError(code, message)
}

// ---------------------------------------------------------------------------
// 编码别名归一化
// ---------------------------------------------------------------------------

const ENCODING_ALIASES = new Map([
  ['utf-8', 'utf-8'],
  ['utf8', 'utf-8'],
  ['unicode11utf8', 'utf-8'],
  ['utf-16le', 'utf-16le'],
  ['utf16le', 'utf-16le'],
  ['ucs2', 'utf-16le'],
  ['ucs-2', 'utf-16le'],
  ['unicode11utf16le', 'utf-16le'],
  ['utf-16be', 'utf-16be'],
  ['utf16be', 'utf-16be'],
  ['unicodefffe', 'utf-16be'],
  ['gb18030', 'gb18030'],
  ['gb-18030', 'gb18030'],
  ['gbk', 'gb18030'],
  ['gb2312', 'gb18030'],
  ['cp936', 'gb18030'],
  ['big5', 'big5'],
  ['big5-hkscs', 'big5'],
  ['cp950', 'big5'],
  ['shift_jis', 'shift_jis'],
  ['shift-jis', 'shift_jis'],
  ['sjis', 'shift_jis'],
  ['cp932', 'shift_jis'],
  ['windows-31j', 'shift_jis'],
  ['ms932', 'shift_jis'],
])

/**
 * 归一化编码名（大小写不敏感，容忍常见别名）。
 * 未知/无效 → 返回 null（调用方抛 ENCODING_UNSUPPORTED）。
 */
function normalizeEncodingName(name) {
  if (typeof name !== 'string') return null
  const key = name.trim().toLowerCase().replace(/_/g, '-')
  return ENCODING_ALIASES.get(key) || null
}

// ---------------------------------------------------------------------------
// 字节容器工具
// ---------------------------------------------------------------------------

function isBytes(value) {
  return value instanceof Uint8Array
}

function toU8(buffer) {
  if (buffer instanceof Uint8Array) return buffer
  if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer)
  throw createEncodingError('INVALID_INPUT', 'buffer 必须是 Buffer/Uint8Array/ArrayBuffer')
}

/** 取 Buffer 视图的零拷贝切片（保持 Buffer 类型便于 R2 窗口拼接） */
function sliceBytes(buffer, start, end) {
  if (Buffer.isBuffer(buffer)) return buffer.subarray(start, end)
  const u8 = toU8(buffer)
  return Buffer.from(u8.buffer, u8.byteOffset + start, end - start)
}

// ---------------------------------------------------------------------------
// BOM 检测与剥离
// ---------------------------------------------------------------------------

/**
 * 检测前置 BOM。返回 null 或 { encoding, length }。
 * encoding ∈ 'utf-8' | 'utf-16le' | 'utf-16be' | 'utf-32le' | 'utf-32be'。
 * UTF-32 BOM 也识别（避免 FF FE 00 00 被误判为 UTF-16LE），由调用方处理为不支持。
 */
function detectBom(buffer) {
  const u8 = toU8(buffer)
  if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
    return { encoding: 'utf-8', length: 3 }
  }
  if (u8.length >= 4 && u8[0] === 0xff && u8[1] === 0xfe && u8[2] === 0x00 && u8[3] === 0x00) {
    return { encoding: 'utf-32le', length: 4 }
  }
  if (u8.length >= 4 && u8[0] === 0x00 && u8[1] === 0x00 && u8[2] === 0xfe && u8[3] === 0xff) {
    return { encoding: 'utf-32be', length: 4 }
  }
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
    return { encoding: 'utf-16le', length: 2 }
  }
  if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) {
    return { encoding: 'utf-16be', length: 2 }
  }
  return null
}

/**
 * 剥离前置 BOM。
 * encoding 提供时只剥离与该编码匹配的 BOM；不提供时按 detectBom 结果剥离。
 * 返回 { buffer（零拷贝视图）, bomLength }。
 */
function stripBom(buffer, encoding) {
  const u8 = toU8(buffer)
  const bom = detectBom(u8)
  let bomLength = 0
  if (bom) {
    if (encoding === undefined || bom.encoding === normalizeEncodingName(encoding)) {
      bomLength = bom.length
    }
  }
  return {
    buffer: bomLength > 0 ? sliceBytes(buffer, bomLength, u8.length) : buffer,
    bomLength,
  }
}

// ---------------------------------------------------------------------------
// 编码单元扫描器
// ---------------------------------------------------------------------------

/**
 * 扫描器结果：
 * {
 *   encoding,                                 归一化编码名
 *   units: [{ start, end, codePointCount, special }],  完整单元源字节边界（相对输入 buffer）
 *   incomplete: Buffer | null,                尾随不完整字节（供窗口拼接；仅非 final/probe 且有残缺时）
 *   failed: boolean,                          fatal 失败（默认/final 模式）
 *   errorCode: 'DECODE_FAILED' | null,
 *   illegalOffset: number | null,             首个硬非法字节偏移（全部模式信息性提供）
 * }
 *
 * options:
 * - final: true → 尾随残缺序列视为 DECODE_FAILED（EOF 定稿）；
 * - probe: true → 不因残缺/非法而 failed（检测评分用，仅信息性保留非法偏移）。
 */
function scanEncodedUnits(buffer, encoding, options = {}) {
  const enc = normalizeEncodingName(encoding)
  if (!enc) {
    throw createEncodingError('ENCODING_UNSUPPORTED', `不支持的编码: ${String(encoding)}`)
  }
  if (!isBytes(buffer)) {
    throw createEncodingError('INVALID_INPUT', 'scanEncodedUnits 需要 Buffer/Uint8Array')
  }
  const final = options.final === true
  const probe = options.probe === true
  const u8 = toU8(buffer)
  const len = u8.length
  const units = []
  let failed = false
  let errorCode = null
  let illegalOffset = null
  let incompleteStart = -1

  const fail = (offset) => {
    if (illegalOffset === null) illegalOffset = offset
    failed = true
    errorCode = 'DECODE_FAILED'
  }

  let i = 0
  switch (enc) {
    case 'utf-8': {
      while (i < len) {
        const b0 = u8[i]
        if (b0 < 0x80) {
          units.push({ start: i, end: i + 1, codePointCount: 1, special: false })
          i += 1
          continue
        }
        if (b0 >= 0xc2 && b0 <= 0xdf) {
          if (i + 2 > len) { incompleteStart = i; break }
          const b1 = u8[i + 1]
          if (b1 < 0x80 || b1 > 0xbf) { fail(i + 1); break }
          units.push({ start: i, end: i + 2, codePointCount: 1, special: false })
          i += 2
          continue
        }
        if (b0 >= 0xe0 && b0 <= 0xef) {
          if (i + 3 > len) { incompleteStart = i; break }
          const b1 = u8[i + 1]
          let min = 0x80
          let max = 0xbf
          if (b0 === 0xe0) min = 0xa0 // 拒绝过长（U+0000-U+07FF 的 3 字节表示）
          else if (b0 === 0xed) max = 0x9f // 拒绝代理区（U+D800-U+DFFF）
          if (b1 < min || b1 > max) { fail(i + 1); break }
          const b2 = u8[i + 2]
          if (b2 < 0x80 || b2 > 0xbf) { fail(i + 2); break }
          units.push({ start: i, end: i + 3, codePointCount: 1, special: false })
          i += 3
          continue
        }
        if (b0 >= 0xf0 && b0 <= 0xf4) {
          if (i + 4 > len) { incompleteStart = i; break }
          const b1 = u8[i + 1]
          let min = 0x80
          let max = 0xbf
          if (b0 === 0xf0) min = 0x90 // 拒绝过长（U+0000-U+FFFF 的 4 字节表示）
          else if (b0 === 0xf4) max = 0x8f // 拒绝超出 U+10FFFF
          if (b1 < min || b1 > max) { fail(i + 1); break }
          const b2 = u8[i + 2]
          const b3 = u8[i + 3]
          if (b2 < 0x80 || b2 > 0xbf) { fail(i + 2); break }
          if (b3 < 0x80 || b3 > 0xbf) { fail(i + 3); break }
          units.push({ start: i, end: i + 4, codePointCount: 1, special: false })
          i += 4
          continue
        }
        // 0x80-0xC1（孤立续字节 / 过长首字节）、0xF5-0xFF（超 U+10FFFF）
        fail(i)
        break
      }
      break
    }

    case 'utf-16le':
    case 'utf-16be': {
      const le = enc === 'utf-16le'
      while (i < len) {
        if (i + 2 > len) { incompleteStart = i; break }
        const u = le ? u8[i] | (u8[i + 1] << 8) : (u8[i] << 8) | u8[i + 1]
        if (u >= 0xd800 && u <= 0xdbff) {
          // 高代理：必须紧跟低代理，4 字节一个单元
          if (i + 4 > len) { incompleteStart = i; break }
          const u2 = le ? u8[i + 2] | (u8[i + 3] << 8) : (u8[i + 2] << 8) | u8[i + 3]
          if (u2 < 0xdc00 || u2 > 0xdfff) { fail(i + 2); break }
          units.push({ start: i, end: i + 4, codePointCount: 1, special: false })
          i += 4
          continue
        }
        if (u >= 0xdc00 && u <= 0xdfff) { fail(i); break } // 孤立低代理
        units.push({ start: i, end: i + 2, codePointCount: 1, special: false })
        i += 2
        continue
      }
      break
    }

    case 'gb18030': {
      while (i < len) {
        const b0 = u8[i]
        if (b0 <= 0x80) { // 00-7F 单字节 + 0x80 = €
          units.push({ start: i, end: i + 1, codePointCount: 1, special: false })
          i += 1
          continue
        }
        // 首字节 81-FE（v7 §2.1）
        if (b0 > 0xfe) { fail(i); break }
        if (i + 1 >= len) { incompleteStart = i; break }
        const b1 = u8[i + 1]
        if (b1 >= 0x30 && b1 <= 0x39) {
          // 四字节序列：81-FE 30-39 81-FE 30-39
          if (i + 4 > len) { incompleteStart = i; break }
          const b2 = u8[i + 2]
          const b3 = u8[i + 3]
          if (b2 < 0x81 || b2 > 0xfe) { fail(i + 2); break }
          if (b3 < 0x30 || b3 > 0x39) { fail(i + 3); break }
          units.push({ start: i, end: i + 4, codePointCount: 1, special: false })
          i += 4
          continue
        }
        // 双字节：次字节 40-FE 且 ≠ 7F
        if (b1 >= 0x40 && b1 <= 0xfe && b1 !== 0x7f) {
          units.push({ start: i, end: i + 2, codePointCount: 1, special: false })
          i += 2
          continue
        }
        fail(i + 1)
        break
      }
      break
    }

    case 'big5': {
      while (i < len) {
        const b0 = u8[i]
        if (b0 <= 0x7f) {
          units.push({ start: i, end: i + 1, codePointCount: 1, special: false })
          i += 1
          continue
        }
        // 首字节 81-FE（v7 §2.1）
        if (b0 < 0x81 || b0 > 0xfe) { fail(i); break }
        if (i + 1 >= len) { incompleteStart = i; break }
        const b1 = u8[i + 1]
        const okTrail = (b1 >= 0x40 && b1 <= 0x7e) || (b1 >= 0xa1 && b1 <= 0xfe)
        if (!okTrail) { fail(i + 1); break }
        const key = (b0 << 8) | b1
        if (BIG5_SPECIAL.has(key)) {
          // 特殊单元：规范组合序列，codePointCount = 2（v7 §2.2）
          units.push({ start: i, end: i + 2, codePointCount: 2, special: true })
        } else {
          units.push({ start: i, end: i + 2, codePointCount: 1, special: false })
        }
        i += 2
        continue
      }
      break
    }

    case 'shift_jis': {
      while (i < len) {
        const b0 = u8[i]
        if (b0 <= 0x7f) {
          units.push({ start: i, end: i + 1, codePointCount: 1, special: false })
          i += 1
          continue
        }
        if (b0 >= 0xa1 && b0 <= 0xdf) {
          // 半角片假名单字节
          units.push({ start: i, end: i + 1, codePointCount: 1, special: false })
          i += 1
          continue
        }
        if ((b0 >= 0x81 && b0 <= 0x9f) || (b0 >= 0xe0 && b0 <= 0xfc)) {
          if (i + 1 >= len) { incompleteStart = i; break }
          const b1 = u8[i + 1]
          if ((b1 >= 0x40 && b1 <= 0x7e) || (b1 >= 0x80 && b1 <= 0xfc)) {
            units.push({ start: i, end: i + 2, codePointCount: 1, special: false })
            i += 2
            continue
          }
          fail(i + 1)
          break
        }
        fail(i)
        break
      }
      break
    }
  }

  // 尾随残缺处理
  let incomplete = null
  if (incompleteStart >= 0) {
    if (final) {
      fail(incompleteStart)
    } else if (!probe) {
      incomplete = sliceBytes(buffer, incompleteStart, len)
    }
  }
  if (probe) {
    // 探测模式：残缺/非法均不视为整体失败，但保留信息性错误标记
    failed = false
  }

  return {
    encoding: enc,
    units,
    incomplete,
    failed,
    errorCode: failed || illegalOffset !== null ? 'DECODE_FAILED' : null,
    illegalOffset,
  }
}

// ---------------------------------------------------------------------------
// 统一解码基础函数
// ---------------------------------------------------------------------------

/**
 * 按扫描单元解码并构建三套映射（v7 §2.3 的前置基础，供 R2 DecodedBlock 使用）。
 *
 * 输入 units 必须来自 scanEncodedUnits 对同一 buffer 的扫描结果。
 * 实现要点：
 * - 连续非特殊单元合并为一个字节段，TextDecoder 调用恰一次（fatal + ignoreBOM）；
 * - 使用 JavaScript code-point iterator（`[...decoded]`）遍历解码结果，
 *   每个普通单元领取一个实际 code point fragment（BMP → length=1, 增补 → length=2）；
 *   **禁止通过字节宽度 / CODE_UNITS_PER_BYTE_WIDTH 推断 code-unit 数**
 *   （GB18030 四字节可同时映射 BMP 和增补字符）；
 * - Big5 特殊单元自解码规范组合序列，永不进入 TextDecoder；
 * - codeUnitStarts（UTF-16 code unit 维度，text.slice 专用）与
 *   codePointStarts（code point 维度，charCursor/column/maxChars 专用）为前缀数组（长度 unitCount+1）；
 * - byteEnds 为每单元源字节结束偏移（相对输入 buffer，长度 unitCount）；
 * - 防御性校验：片段 code point 数与扫描结果不符 → INTERNAL（绝不静默重算）。
 *
 * 返回 { text, fragments, codeUnitStarts, codePointStarts, byteEnds, unitCount, encoding }
 */
function decodeEncodedUnits(units, buffer, encoding) {
  const enc = normalizeEncodingName(encoding)
  if (!enc) {
    throw createEncodingError('ENCODING_UNSUPPORTED', `不支持的编码: ${String(encoding)}`)
  }
  if (!Array.isArray(units) || !isBytes(buffer)) {
    throw createEncodingError('INVALID_INPUT', 'decodeEncodedUnits 需要 units 数组与 Buffer/Uint8Array')
  }
  const u8 = toU8(buffer)
  const n = units.length
  const codeUnitStarts = new Uint32Array(n + 1)
  const codePointStarts = new Uint32Array(n + 1)
  const byteEnds = new Uint32Array(n)
  const fragments = new Array(n)
  const textParts = []
  let cu = 0
  let cp = 0

  // 一次调用共用一个解码器（无状态，跨段复用安全）
  const decoder = new TextDecoder(enc, { fatal: true, ignoreBOM: true })

  /**
   * 消费连续普通（非 special）单元段 [runStart, runEnd)。
   * 一次 TextDecoder 调用 → code-point iterator 分配 fragment → 填充三套映射。
   * 不使用任何字节宽度推断；code-unit 数完全由实际解码结果决定。
   */
  const flushRun = (runStart, runEnd) => {
    if (runStart >= runEnd) return
    const s0 = units[runStart].start
    const s1 = units[runEnd - 1].end
    let decoded
    try {
      decoded = decoder.decode(sliceBytes(buffer, s0, s1))
    } catch (err) {
      throw createEncodingError('DECODE_FAILED', `解码失败 (${enc}): ${err.message}`)
    }
    // 用 code-point iterator 展开解码文本——每个 JS 字符 = 1 个 Unicode code point
    const codePoints = [...decoded]
    const unitCount = runEnd - runStart
    if (codePoints.length !== unitCount) {
      throw createEncodingError(
        'INTERNAL',
        `解码 code point 数与扫描单元数不一致 (${enc}): ${codePoints.length} != ${unitCount}`
      )
    }
    for (let k = runStart; k < runEnd; k++) {
      const idx = k - runStart
      const frag = codePoints[idx]
      // 防御性校验：fragment 自身 code point 数应与扫描一致
      if ([...frag].length !== units[k].codePointCount) {
        throw createEncodingError(
          'INTERNAL',
          `单元 code point 数与扫描结果不一致 (${enc}): ${[...frag].length} != ${units[k].codePointCount}`
        )
      }
      fragments[k] = frag
      textParts.push(frag)
      codeUnitStarts[k] = cu
      codePointStarts[k] = cp
      cu += frag.length // BMP = 1, 增补 = 2（由实际 code point 决定）
      cp += units[k].codePointCount
    }
  }

  let runStart = -1
  for (let i = 0; i < n; i++) {
    const unit = units[i]
    byteEnds[i] = unit.end
    if (unit.special) {
      if (enc !== 'big5') {
        throw createEncodingError('INTERNAL', 'special 单元只能出现在 big5 扫描结果中')
      }
      if (runStart >= 0) {
        flushRun(runStart, i)
        runStart = -1
      }
      if (unit.end - unit.start !== 2) {
        throw createEncodingError('INTERNAL', 'big5 special 单元必须是 2 字节')
      }
      const key = (u8[unit.start] << 8) | u8[unit.start + 1]
      const frag = BIG5_SPECIAL.get(key)
      if (frag === undefined) {
        throw createEncodingError('INTERNAL', `未知 big5 special 单元 0x${key.toString(16)}`)
      }
      codeUnitStarts[i] = cu
      codePointStarts[i] = cp
      cu += frag.length
      cp += unit.codePointCount
      fragments[i] = frag
      textParts.push(frag)
    } else {
      if (runStart < 0) runStart = i
      // 普通单元：延迟到 flushRun 统一计算 codeUnitStarts/codePointStarts，
      // 避免用字节宽度猜测 code-unit 数量
    }
  }
  if (runStart >= 0) flushRun(runStart, n)

  codeUnitStarts[n] = cu
  codePointStarts[n] = cp

  return {
    text: textParts.join(''),
    fragments,
    codeUnitStarts,
    codePointStarts,
    byteEnds,
    unitCount: n,
    encoding: enc,
  }
}

/**
 * 整体解码：剥离匹配 BOM → 扫描（final:true，残缺即 DECODE_FAILED）→ 解码。
 * options: { stripBom?: boolean（默认 true） }
 * 返回 { text, encoding, bomLength, unitCount }。
 * 解码失败（非法序列/EOF 残缺）抛 EncodingError('DECODE_FAILED')。
 */
function decodeBuffer(buffer, encoding, options = {}) {
  const enc = normalizeEncodingName(encoding)
  if (!enc) {
    throw createEncodingError('ENCODING_UNSUPPORTED', `不支持的编码: ${String(encoding)}`)
  }
  const strip = options.stripBom !== false
  let body = buffer
  let bomLength = 0
  if (strip) {
    const r = stripBom(buffer, enc)
    body = r.buffer
    bomLength = r.bomLength
  }
  const scan = scanEncodedUnits(body, enc, { final: true })
  if (scan.failed) {
    throw createEncodingError('DECODE_FAILED', `解码失败 (${enc}): 非法序列或 EOF 残缺`)
  }
  const out = decodeEncodedUnits(scan.units, body, enc)
  return {
    text: out.text,
    encoding: enc,
    bomLength,
    unitCount: out.unitCount,
  }
}

// ---------------------------------------------------------------------------
// 编码检测（v7 §四）
// ---------------------------------------------------------------------------

/** 文本统计：可打印率 / 控制字符率 / 语言特征计数 */
function analyzeText(text) {
  let total = 0
  let printable = 0
  let control = 0
  let simplified = 0
  let traditional = 0
  let kana = 0
  let halfwidthKana = 0
  let han = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0)
    total += 1
    const isControl = cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)
    if (isControl) {
      control += 1
    } else {
      printable += 1
    }
    if ((cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x20000 && cp <= 0x2a6df)) {
      han += 1
    }
    if (cp >= 0x3040 && cp <= 0x30ff) kana += 1
    if (cp >= 0xff65 && cp <= 0xff9f) halfwidthKana += 1
    if (SIMPLIFIED_SIGNATURE.indexOf(ch) >= 0) simplified += 1
    if (TRADITIONAL_SIGNATURE.indexOf(ch) >= 0) traditional += 1
  }
  return {
    total,
    printableRate: total > 0 ? printable / total : 0,
    controlRate: total > 0 ? control / total : 0,
    simplified,
    traditional,
    kana,
    halfwidthKana,
    han,
  }
}

/**
 * UTF-16 证据：奇偶 NUL、尾部对齐、代理合法性（v7 §四 第 3 条）。
 * strong：NUL 奇偶占优（≥2 且 3 倍于另一侧）+ 代理合法性通过 + 尾部对齐兼容。
 */
function evaluateUtf16(u8) {
  const len = u8.length
  let nulOdd = 0
  let nulEven = 0
  for (let i = 0; i < len; i++) {
    if (u8[i] === 0) {
      if (i % 2 === 1) nulOdd += 1
      else nulEven += 1
    }
  }
  const scanLe = scanEncodedUnits(u8, 'utf-16le', { probe: true })
  const scanBe = scanEncodedUnits(u8, 'utf-16be', { probe: true })
  const leLegal = scanLe.illegalOffset === null
  const beLegal = scanBe.illegalOffset === null
  // 尾部对齐：奇数长度时，悬挂字节为低字节（LE，非 0x00）或高字节（BE，0x00）
  const tail = len % 2 === 1 ? u8[len - 1] : -1
  const leTailOk = tail === -1 || tail !== 0x00
  const beTailOk = tail === -1 || tail === 0x00
  const strongLe = leLegal && nulOdd >= 2 && nulOdd > nulEven * 3 && leTailOk
  const strongBe = beLegal && nulEven >= 2 && nulEven > nulOdd * 3 && beTailOk
  return {
    le: { nulOdd, nulEven, tailOk: leTailOk, legal: leLegal, strong: strongLe },
    be: { nulOdd, nulEven, tailOk: beTailOk, legal: beLegal, strong: strongBe },
    tail,
  }
}

/**
 * UTF-16 候选的结构分：NUL 证据加分，证据不足重罚（避免把 8 位编码文本误判为 UTF-16）。
 * 证据不足时罚 -20 而非 -30：纯 CJK 的 UTF-16 文本可无任何 NUL 字节，
 * 需要配合汉字特征分（见 scoreCandidate）才能正确归位为 UTF-16 候选。
 */
function utf16StructuralScore(ev) {
  const pairs = Math.max(1, (ev.nulOdd + ev.nulEven + 1) / 2)
  const rate = (ev.nulOdd + ev.nulEven) / pairs
  let s = Math.min(15, rate * 30)
  if (rate < 0.02) s -= 20
  return s
}

/** 语言特征分（简体/繁体/假名/四字节特征/欧元号），各编码独立维度 */
function languageBonus(enc, scan, stats, euroBytes) {
  let s = 0
  switch (enc) {
    case 'gb18030': {
      const gb4 = countFourByteUnits(scan)
      s += Math.min(8, gb4 * 2)
      s += euroBytes > 0 ? 3 : 0
      s += Math.min(10, stats.simplified * 2)
      s -= Math.min(4, stats.traditional)
      return Math.max(0, s)
    }
    case 'big5': {
      s += Math.min(10, stats.traditional * 2)
      s -= Math.min(6, stats.simplified)
      return Math.max(0, s)
    }
    case 'shift_jis': {
      s += Math.min(10, stats.kana * 1.5)
      s += stats.halfwidthKana > 0 ? 2 : 0
      return Math.max(0, s)
    }
    case 'utf-8': {
      s += Math.min(12, Math.max(stats.simplified * 2, stats.traditional * 2, stats.kana * 1.5))
      return s
    }
    default:
      return 0
  }
}

/**
 * 单个候选编码评分。
 * 依据 v7 §四 第 4 条：合法序列率、控制字符率、可打印率、语言特征。
 * 任一环节 fatal 失败（扫描非法/解码失败）→ 该候选排除（返回 null）。
 */
function scoreCandidate(u8, enc, ev16, previewLength) {
  const scan = scanEncodedUnits(u8, enc, { probe: true })
  let consumed = 0
  for (const unit of scan.units) consumed += unit.end - unit.start
  const len = u8.length
  const legalRate = len > 0 ? consumed / len : 1
  if (legalRate <= 0) return null

  // 0x80 = € 仅对 gb18030 是合法单字节（8 位编码中唯一含 0x80 者）
  let euroBytes = 0
  if (enc === 'gb18030') {
    for (const unit of scan.units) {
      if (unit.end - unit.start === 1 && u8[unit.start] === 0x80) euroBytes += 1
    }
  }
  let text
  try {
    text = decodeEncodedUnits(scan.units, u8, enc).text
  } catch (err) {
    if (err instanceof EncodingError && err.code === 'DECODE_FAILED') return null
    throw err
  }
  const stats = analyzeText(text)
  let score =
    legalRate * 45 +
    stats.printableRate * 25 +
    (1 - stats.controlRate) * 10 +
    languageBonus(enc, scan, stats, euroBytes)
  if (enc === 'utf-16le' || enc === 'utf-16be') {
    const ev = enc === 'utf-16le' ? ev16.le : ev16.be
    // 汉字特征分：UTF-16 视图自身解码为高质量 CJK 文本（如纯 CJK 无 NUL 的
    // UTF-16）时补偿 NUL 证据缺失；对 8 位编码文本的 UTF-16 乱码视图通常无效。
    score += utf16StructuralScore(ev) + Math.min(20, stats.han * 4)
  }
  return {
    encoding: enc,
    score: Math.round(score * 100) / 100,
    legalRate: Math.round(legalRate * 10000) / 10000,
    controlRate: Math.round(stats.controlRate * 10000) / 10000,
    printableRate: Math.round(stats.printableRate * 10000) / 10000,
    language: {
      simplified: stats.simplified,
      traditional: stats.traditional,
      kana: stats.kana,
      halfwidthKana: stats.halfwidthKana,
      han: stats.han,
      gb4ByteUnits: enc === 'gb18030' ? countFourByteUnits(scan) : 0,
      euroBytes,
    },
    preview: makePreview(text, previewLength),
  }
}

function countFourByteUnits(scan) {
  let count = 0
  for (const unit of scan.units) {
    if (unit.end - unit.start === 4) count += 1
  }
  return count
}

/** 预览：按 code point 截断，避免切断代理对/组合序列 */
function makePreview(text, length) {
  if (length <= 0 || text.length === 0) return ''
  const arr = Array.from(text)
  if (arr.length <= length) return text
  return arr.slice(0, length).join('')
}

/**
 * 编码检测（v7 §四 流程，写死）：
 * 1. BOM 直接定案（UTF-32 BOM → ENCODING_UNSUPPORTED）；
 * 2. 纯 ASCII（无 NUL）→ utf-8，不让 legacy 编码竞争；
 * 3. UTF-16LE/BE：奇偶 NUL + 尾部对齐 + 代理合法性，强证据直接定案；
 * 4. gb18030/big5/shift_jis + utf-8（+ 合法的 utf-16 候选）按
 *    合法序列率/控制字符率/可打印率/语言特征评分；
 * 5. 分差 < 8 → low confidence（返回候选与预览）；
 * 6. 所有候选 fatal 失败 → { ok:false, code:'DECODE_FAILED' }；
 * 7. 不依赖系统区域设置；预览剥离 BOM；只消费传入的探测 Buffer。
 *
 * options: { previewLength?: number（默认 200） }
 */
function detectEncoding(buffer, options = {}) {
  if (!isBytes(buffer)) {
    throw createEncodingError('INVALID_INPUT', 'detectEncoding 需要 Buffer/Uint8Array')
  }
  const previewLength =
    typeof options.previewLength === 'number' && options.previewLength >= 0
      ? Math.floor(options.previewLength)
      : DEFAULT_PREVIEW_LENGTH
  const u8 = toU8(buffer)
  const len = u8.length

  // 1. BOM 直接定案
  const bom = detectBom(u8)
  if (bom) {
    if (bom.encoding === 'utf-32le' || bom.encoding === 'utf-32be') {
      return { ok: false, code: 'ENCODING_UNSUPPORTED', detectedBom: bom.encoding }
    }
    const body = sliceBytes(buffer, bom.length, len)
    try {
      const decoded = decodeBuffer(body, bom.encoding, { stripBom: false })
      const candidate = {
        encoding: bom.encoding,
        score: 100,
        legalRate: 1,
        controlRate: 0,
        printableRate: 0,
        language: { simplified: 0, traditional: 0, kana: 0, halfwidthKana: 0, han: 0, gb4ByteUnits: 0, euroBytes: 0 },
        preview: makePreview(decoded.text, previewLength),
      }
      return {
        ok: true,
        encoding: bom.encoding,
        confidence: 'high',
        detectedByBom: true,
        candidates: [candidate],
        preview: candidate.preview,
      }
    } catch (err) {
      if (err instanceof EncodingError && err.code === 'DECODE_FAILED') {
        return { ok: false, code: 'DECODE_FAILED' }
      }
      throw err
    }
  }

  // 2. 纯 ASCII（无 NUL）：不让 legacy 编码竞争
  let asciiOnly = true
  for (let i = 0; i < len; i++) {
    if (u8[i] >= 0x80 || u8[i] === 0x00) {
      asciiOnly = false
      break
    }
  }
  if (asciiOnly) {
    let text = ''
    try {
      text = decodeBuffer(u8, 'utf-8', { stripBom: false }).text
    } catch (err) {
      if (err instanceof EncodingError && err.code === 'DECODE_FAILED') {
        return { ok: false, code: 'DECODE_FAILED' }
      }
      throw err
    }
    const candidate = {
      encoding: 'utf-8',
      score: 100,
      legalRate: 1,
      controlRate: 0,
      printableRate: 1,
      language: { simplified: 0, traditional: 0, kana: 0, halfwidthKana: 0, han: 0, gb4ByteUnits: 0, euroBytes: 0 },
      preview: makePreview(text, previewLength),
    }
    return {
      ok: true,
      encoding: 'utf-8',
      confidence: 'high',
      asciiOnly: true,
      candidates: [candidate],
      preview: candidate.preview,
    }
  }

  // 3. UTF-16 强证据直接定案
  const ev16 = evaluateUtf16(u8)
  if (ev16.le.strong) {
    return decisiveUtf16('utf-16le', sliceBytes(buffer, 0, len), previewLength)
  }
  if (ev16.be.strong) {
    return decisiveUtf16('utf-16be', sliceBytes(buffer, 0, len), previewLength)
  }

  // 4. 评分竞争（utf-8 + 三个 8 位编码 + 代理合法的 utf-16 候选）
  const pool = ['utf-8', 'gb18030', 'big5', 'shift_jis']
  if (ev16.le.legal) pool.push('utf-16le')
  if (ev16.be.legal) pool.push('utf-16be')
  const scored = []
  for (const enc of pool) {
    const c = scoreCandidate(u8, enc, ev16, previewLength)
    if (c) scored.push(c)
  }

  // 6. 所有候选 fatal 失败
  if (scored.length === 0) {
    return { ok: false, code: 'DECODE_FAILED' }
  }

  scored.sort((a, b) => b.score - a.score)
  const top = scored[0]
  const second = scored[1]

  // 5. 分差 < 8 → low confidence
  const confidence =
    scored.length === 1 || second === undefined || top.score - second.score >= LOW_CONFIDENCE_DIFF
      ? 'high'
      : 'low'

  return {
    ok: true,
    encoding: top.encoding,
    confidence,
    candidates: scored,
    preview: top.preview,
  }
}

/** UTF-16 强证据定案结果（单候选，高置信度） */
function decisiveUtf16(enc, buffer, previewLength) {
  let text = ''
  try {
    text = decodeBuffer(buffer, enc, { stripBom: false }).text
  } catch (err) {
    if (err instanceof EncodingError && err.code === 'DECODE_FAILED') {
      return { ok: false, code: 'DECODE_FAILED' }
    }
    throw err
  }
  const candidate = {
    encoding: enc,
    score: 100,
    legalRate: 1,
    controlRate: 0,
    printableRate: 1,
    language: { simplified: 0, traditional: 0, kana: 0, halfwidthKana: 0, han: 0, gb4ByteUnits: 0, euroBytes: 0 },
    preview: makePreview(text, previewLength),
  }
  return {
    ok: true,
    encoding: enc,
    confidence: 'high',
    candidates: [candidate],
    preview: candidate.preview,
  }
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

module.exports = {
  SUPPORTED_ENCODINGS,
  BIG5_SPECIAL,
  EncodingError,
  createEncodingError,
  normalizeEncodingName,
  detectBom,
  stripBom,
  scanEncodedUnits,
  decodeEncodedUnits,
  decodeBuffer,
  detectEncoding,
  LOW_CONFIDENCE_DIFF,
  DEFAULT_PREVIEW_LENGTH,
}
