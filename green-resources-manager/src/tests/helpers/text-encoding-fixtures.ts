/**
 * 第 20 阶段 R1 — 多文字编码测试夹具
 *
 * 全部为手工构造的确定原始字节：
 * - UTF-8 / UTF-16 由纯函数（utf8Encode / utf16Encode）按规范手工编码，不依赖系统编码；
 * - GB18030 / Big5 / Shift-JIS 为手工写死的字节表，每一组均在
 *   Node.js v24.15.0 TextDecoder(fatal:true) 下实测验证（2026-08-05）；
 * - 测试断言最终文本 === 期望 Unicode 字符串，夹具错误会在测试中立即暴露。
 *
 * 使用方式: import { GB18030_SENTENCE_BYTES } from './helpers/text-encoding-fixtures'
 */

/** 六种受支持编码（归一化名） */
export const ENCODINGS = ['utf-8', 'utf-16le', 'utf-16be', 'gb18030', 'big5', 'shift_jis'] as const

// ---------------------------------------------------------------------------
// 纯函数编码器（确定性，仅供构造 UTF-8/UTF-16 夹具）
// ---------------------------------------------------------------------------

/**
 * 手工 UTF-8 编码（含增补平面），返回字节数组。
 * 四字节分支使用规范公式（对完整码点 cp 移位，而非偏移量 x=cp-0x10000——
 * 后者会使第二字节恒差 0x10，编出非法过长序列）。
 */
export function utf8Encode(text: string): number[] {
  const out: number[] = []
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number
    if (cp < 0x80) {
      out.push(cp)
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f))
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      )
    }
  }
  return out
}

/** 手工 UTF-16 编码（le/be），代理对占 4 字节 */
export function utf16Encode(text: string, endian: 'le' | 'be'): number[] {
  const out: number[] = []
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number
    const push = (unit: number) => {
      if (endian === 'le') out.push(unit & 0xff, unit >> 8)
      else out.push(unit >> 8, unit & 0xff)
    }
    if (cp >= 0x10000) {
      const x = cp - 0x10000
      push(0xd800 + (x >> 10))
      push(0xdc00 + (x & 0x3ff))
    } else {
      push(cp)
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// BOM
// ---------------------------------------------------------------------------

export const BOM_UTF8 = [0xef, 0xbb, 0xbf]
export const BOM_UTF16LE = [0xff, 0xfe]
export const BOM_UTF16BE = [0xfe, 0xff]
export const BOM_UTF32LE = [0xff, 0xfe, 0x00, 0x00]
export const BOM_UTF32BE = [0x00, 0x00, 0xfe, 0xff]

// ---------------------------------------------------------------------------
// UTF-8
// ---------------------------------------------------------------------------

export const UTF8_TEXT = '你好，世界！Hello 🌟'
export const UTF8_BYTES = utf8Encode(UTF8_TEXT)
/** 增补字符：U+1F680 火箭 🚀 */
export const UTF8_EMOJI_TEXT = '中🚀'
export const UTF8_EMOJI_BYTES = utf8Encode(UTF8_EMOJI_TEXT)

// ---------------------------------------------------------------------------
// GB18030（字节表已实测验证）
// ---------------------------------------------------------------------------

/** 0x80 = €（GB18030 独有单字节） */
export const GB18030_EURO_BYTES = [0x80]
/** 四字节增补平面字符 U+20000（实测 [0x95,0x32,0x82,0x36] → U+20000） */
export const GB18030_FOUR_BYTE_BYTES = [0x95, 0x32, 0x82, 0x36]
export const GB18030_FOUR_BYTE_TEXT = '\u{20000}'

/** 四字节 BMP 字符：U+0080（[0x81,0x30,0x81,0x30]，1 code unit） */
export const GB18030_4BYTE_BMP_0080_BYTES = [0x81, 0x30, 0x81, 0x30]
/** 四字节 BMP 字符：U+0081（[0x81,0x30,0x81,0x31]，1 code unit） */
export const GB18030_4BYTE_BMP_0081_BYTES = [0x81, 0x30, 0x81, 0x31]
/** 四字节 BMP 可打印字符：U+008A（[0x81,0x30,0x82,0x30]，1 code unit，Latin-1 可打印区） */
export const GB18030_4BYTE_BMP_PRINT_BYTES = [0x81, 0x30, 0x82, 0x30]
export const GB18030_4BYTE_BMP_PRINT_TEXT = '\u{008A}'
/** 四字节增补字符：U+1F618 😘（[0x95,0x30,0x81,0x30]，2 code units） */
export const GB18030_4BYTE_SUPP_EMOJI_BYTES = [0x95, 0x30, 0x81, 0x30]
export const GB18030_4BYTE_SUPP_EMOJI_TEXT = '\u{1F618}'

/**
 * 四字节区间验证样本——覆盖 GB18030 四字节不同映射区间，
 * 包含 BMP（1 code unit）与增补字符（2 code units），
 * 所有字节已用 Node v24.15.0 TextDecoder(fatal:true) 实测逐项验证。
 */
export const GB18030_4BYTE_SAMPLES: Array<[number[], string]> = [
  [[0x81, 0x30, 0x81, 0x30], '\u{0080}'],
  [[0x81, 0x30, 0x81, 0x31], '\u{0081}'],
  [[0x81, 0x30, 0x82, 0x30], '\u{008A}'],
  [[0x81, 0x30, 0x82, 0x37], '\u{0091}'],
  [[0x95, 0x30, 0x81, 0x30], '\u{1F618}'],
  [[0x95, 0x32, 0x82, 0x36], '\u{20000}'],
  [[0x95, 0x32, 0x82, 0x37], '\u{20001}'],
  [[0x96, 0x31, 0x82, 0x36], '\u{22C4C}'],
  [[0x96, 0x32, 0x82, 0x36], '\u{23138}'],
]

export const GB18030_SENTENCE_TEXT = '这本书的阅读体验很好，有经典作品与语文学习。'
export const GB18030_SENTENCE_BYTES = [
  0xd5, 0xe2, // 这
  0xb1, 0xbe, // 本
  0xca, 0xe9, // 书
  0xb5, 0xc4, // 的
  0xd4, 0xc4, // 阅
  0xb6, 0xc1, // 读
  0xcc, 0xe5, // 体
  0xd1, 0xe9, // 验
  0xba, 0xdc, // 很
  0xba, 0xc3, // 好
  0xa3, 0xac, // ，
  0xd3, 0xd0, // 有
  0xbe, 0xad, // 经
  0xb5, 0xe4, // 典
  0xd7, 0xf7, // 作
  0xc6, 0xb7, // 品
  0xd3, 0xeb, // 与
  0xd3, 0xef, // 语
  0xce, 0xc4, // 文
  0xd1, 0xa7, // 学
  0xcf, 0xb0, // 习
  0xa1, 0xa3, // 。
]

// ---------------------------------------------------------------------------
// Big5（字节表已实测验证；四个特殊单元为 WHATWG 规范映射）
// ---------------------------------------------------------------------------

/** WHATWG Big5 特判指针（1133/1135/1164/1166）字节对 */
export const BIG5_SPECIAL_BYTES = [0x88, 0x62, 0x88, 0x64, 0x88, 0xa3, 0x88, 0xa5]
/** 对应规范组合序列（Node 当前输出 PUA，本引擎输出规范序列） */
export const BIG5_SPECIAL_TEXTS = ['Ê̄', 'Ê̌', 'ê̄', 'ê̌']

export const BIG5_SENTENCE_TEXT = '這本中文，學習很好。經國時點電圖。'
export const BIG5_SENTENCE_BYTES = [
  0xb3, 0x6f, // 這
  0xa5, 0xbb, // 本
  0xa4, 0xa4, // 中
  0xa4, 0xe5, // 文
  0xa1, 0x41, // ，
  0xbe, 0xc7, // 學
  0xb2, 0xdf, // 習
  0xab, 0xdc, // 很
  0xa6, 0x6e, // 好
  0xa1, 0x43, // 。
  0xb8, 0x67, // 經
  0xb0, 0xea, // 國
  0xae, 0xc9, // 時
  0xc2, 0x49, // 點
  0xb9, 0x71, // 電
  0xb9, 0xcf, // 圖
  0xa1, 0x43, // 。
]

// ---------------------------------------------------------------------------
// Shift-JIS（字节表已实测验证）
// ---------------------------------------------------------------------------

export const SHIFT_JIS_SENTENCE_TEXT = '日本語のテキストです。あいうえお'
export const SHIFT_JIS_SENTENCE_BYTES = [
  0x93, 0xfa, // 日
  0x96, 0x7b, // 本
  0x8c, 0xea, // 語
  0x82, 0xcc, // の
  0x83, 0x65, // テ
  0x83, 0x4c, // キ
  0x83, 0x58, // ス
  0x83, 0x67, // ト
  0x82, 0xc5, // で
  0x82, 0xb7, // す
  0x81, 0x42, // 。
  0x82, 0xa0, // あ
  0x82, 0xa2, // い
  0x82, 0xa4, // う
  0x82, 0xa6, // え
  0x82, 0xa8, // お
]

/** 半角片假名（单字节单元）：ﾊ ﾝ */
export const SHIFT_JIS_HALFWIDTH_BYTES = [0xca, 0xdd]
export const SHIFT_JIS_HALFWIDTH_TEXT = 'ﾊﾝ'

// ---------------------------------------------------------------------------
// 检测专用字节组
// ---------------------------------------------------------------------------

/**
 * 编码歧义样本：[0xA4A4 0xA4E5] 为 Big5「中文」；
 * 同时完全符合 GB18030 双字节结构（A4A4/A4E5 均为合法 GB18030 对），
 * 分差预期 < LOW_CONFIDENCE_DIFF → low confidence。
 */
export const AMBIGUOUS_BIG5_GB_BYTES = [0xa4, 0xa4, 0xa4, 0xe5]

/**
 * 对所有候选编码均 fatal 失败的字节组：
 * 0xFF 在 utf-8/gb18030/big5/shift_jis 中全部非法；
 * [0xFF,0xDB] 在 utf-16le 视图中构成孤立高代理、[0xDB,0xFF] 在 utf-16be 视图中
 * 构成孤立高代理 → 六种编码全部无法解析。
 */
export const ILLEGAL_ALL_BYTES = [0xff, 0xdb, 0xdb, 0xff, 0xdb, 0xff]

// ---------------------------------------------------------------------------
// 扫描器专用字节组（非法 / 残缺）
// ---------------------------------------------------------------------------

/** UTF-8 非法：过长编码 0xC0 0xAF */
export const UTF8_OVERLONG_2 = [0xc0, 0xaf]
/** UTF-8 非法：过长编码 0xC1 0x81 */
export const UTF8_OVERLONG_2B = [0xc1, 0x81]
/** UTF-8 非法：孤立续字节 */
export const UTF8_ISOLATED_CONT = [0x80]
/** UTF-8 非法：3 字节过长 0xE0 0x80 0x80 */
export const UTF8_OVERLONG_3 = [0xe0, 0x80, 0x80]
/** UTF-8 非法：代理区 0xED 0xA0 0x80（U+D800） */
export const UTF8_SURROGATE_3 = [0xed, 0xa0, 0x80]
/** UTF-8 非法：超 U+10FFFF 0xF4 0x90 0x80 0x80 */
export const UTF8_OVER_MAX = [0xf4, 0x90, 0x80, 0x80]
/** UTF-8 非法：0xF5 超范围 */
export const UTF8_OVER_RANGE = [0xf5, 0x80, 0x80, 0x80]

/** UTF-16 孤立高代理（LE 视图） */
export const UTF16_LE_ISOLATED_HIGH = [0x00, 0xd8]
/** UTF-16 孤立低代理（LE 视图） */
export const UTF16_LE_ISOLATED_LOW = [0x00, 0xdc]
/** UTF-16 奇数尾字节 */
export const UTF16_ODD_TAIL = [0x41]
/** UTF-16 合法代理对（LE 视图，U+1F03C） */
export const UTF16_LE_PAIR = [0x3c, 0xd8, 0x3c, 0xdc]

/** GB18030 非法：次字节 0x7F */
export const GB18030_ILLEGAL_TRAIL_7F = [0xd6, 0x7f]
/** GB18030 四字节：第三字节 0x80 非法（应 81-FE） */
export const GB18030_4BYTE_BAD_B2 = [0x95, 0x32, 0x80, 0x30]
/** GB18030 四字节：第四字节 0x40 非法（应 30-39） */
export const GB18030_4BYTE_BAD_B3 = [0x95, 0x32, 0x81, 0x40]
/** GB18030 四字节前缀残缺：仅 [首字节, 0x30-0x39] */
export const GB18030_4BYTE_PREFIX_INCOMPLETE = [0x81, 0x30]
/** GB18030 非法首字节 0xFF（首字节须 ≤ 0xFE，v7 §2.1）*/
export const GB18030_ILLEGAL_LEAD_FF = [0xff, 0x41]
/** GB18030 非法首字节 0xFF 四字节前缀 */
export const GB18030_ILLEGAL_LEAD_FF_4BYTE = [0xff, 0x30, 0x81, 0x30]

/**
 * Big5 未映射指针 [0xA3, 0xC0]：字节结构合法但 WHATWG Big5 索引无对应码点，
 * ICU TextDecoder(fatal:true) 实测抛错（2026-08-05）。
 */
export const BIG5_UNMAPPED_BYTES = [0xa3, 0xc0]

/** Big5 非法：次字节 0x7F（不属于 40-7E 或 A1-FE） */
export const BIG5_ILLEGAL_TRAIL_7F = [0xa4, 0x7f]
/** Big5 非法：次字节 0x80（不属于 40-7E 或 A1-FE） */
export const BIG5_ILLEGAL_TRAIL_80 = [0xa4, 0x80]
/** Big5 非法首字节 0x80（首字节须在 81-FE，v7 §2.1）*/
export const BIG5_ILLEGAL_LEAD_80 = [0x80, 0x41]
/** Big5 非法首字节 0xFF（首字节须在 81-FE，v7 §2.1）*/
export const BIG5_ILLEGAL_LEAD_FF = [0xff, 0x41]

/** Shift-JIS 非法：首字节 0xA0 不属于合法 lead 集合 */
export const SJIS_ILLEGAL_LEAD_A0 = [0xa0, 0x41]
/** Shift-JIS 非法：次字节 0x7F */
export const SJIS_ILLEGAL_TRAIL_7F = [0x93, 0x7f]
