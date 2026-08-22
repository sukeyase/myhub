/**
 * 第 20 阶段 R1 — 编码检测测试（§15 #3 / v7 §四）
 *
 * 覆盖：BOM 直接定案（UTF-8/16LE/16BE）；纯 ASCII 不让 legacy 竞争；
 * 无 BOM UTF-16（奇偶 NUL + 尾部对齐 + 代理合法性）；
 * GB18030 四字节特征；Big5 与 Shift-JIS；编码歧义 low confidence + 候选预览；
 * 全部候选 fatal 失败 → DECODE_FAILED；不受系统区域设置影响；预览剥离 BOM。
 *
 * 全部使用纯 Buffer，禁止访问真实 SaveData。
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import {
  utf8Encode,
  utf16Encode,
  BOM_UTF8,
  BOM_UTF16LE,
  BOM_UTF16BE,
  BOM_UTF32LE,
  BOM_UTF32BE,
  UTF8_TEXT,
  UTF8_BYTES,
  GB18030_EURO_BYTES,
  GB18030_FOUR_BYTE_BYTES,
  GB18030_4BYTE_BMP_0080_BYTES,
  GB18030_4BYTE_BMP_PRINT_BYTES,
  GB18030_SENTENCE_TEXT,
  GB18030_SENTENCE_BYTES,
  BIG5_SENTENCE_TEXT,
  BIG5_SENTENCE_BYTES,
  SHIFT_JIS_SENTENCE_TEXT,
  SHIFT_JIS_SENTENCE_BYTES,
  AMBIGUOUS_BIG5_GB_BYTES,
  ILLEGAL_ALL_BYTES,
} from './helpers/text-encoding-fixtures'

const require = createRequire(import.meta.url)
const { detectEncoding, decodeBuffer, EncodingError, LOW_CONFIDENCE_DIFF } =
  require('../../electron/services/text-encoding')

const B = (bytes: number[]): Buffer => Buffer.from(bytes)
const concat = (...parts: number[][]): Buffer => B(parts.flat())

describe('BOM 直接定案', () => {
  it('UTF-8 BOM → utf-8 high，预览剥离 BOM', () => {
    const r = detectEncoding(concat(BOM_UTF8, UTF8_BYTES))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('utf-8')
    expect(r.confidence).toBe('high')
    expect(r.detectedByBom).toBe(true)
    expect(r.preview).toBe(UTF8_TEXT)
    expect(r.preview?.startsWith('﻿')).toBe(false)
  })

  it('UTF-16LE BOM → utf-16le high，预览剥离 BOM', () => {
    const body = utf16Encode('Hello 中文', 'le')
    const r = detectEncoding(concat(BOM_UTF16LE, body))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('utf-16le')
    expect(r.confidence).toBe('high')
    expect(r.preview).toBe('Hello 中文')
  })

  it('UTF-16BE BOM → utf-16be high，预览剥离 BOM', () => {
    const body = utf16Encode('Hello 中文', 'be')
    const r = detectEncoding(concat(BOM_UTF16BE, body))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('utf-16be')
    expect(r.confidence).toBe('high')
    expect(r.preview).toBe('Hello 中文')
  })

  it('UTF-32 BOM → ENCODING_UNSUPPORTED（不被误判为 UTF-16）', () => {
    for (const bom of [BOM_UTF32LE, BOM_UTF32BE]) {
      const r = detectEncoding(concat(bom, [0x41]))
      expect(r.ok).toBe(false)
      expect(r.code).toBe('ENCODING_UNSUPPORTED')
    }
  })
})

describe('纯 ASCII 快速通道', () => {
  it('纯 ASCII → utf-8 high，不让 legacy 编码竞争', () => {
    const r = detectEncoding(B([...utf8Encode('Hello, World! This is plain ascii.')]))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('utf-8')
    expect(r.confidence).toBe('high')
    expect(r.asciiOnly).toBe(true)
    expect(r.candidates).toHaveLength(1)
    expect(r.candidates[0].encoding).toBe('utf-8')
    expect(r.preview).toBe('Hello, World! This is plain ascii.')
  })

  it('空输入 → utf-8 asciiOnly', () => {
    const r = detectEncoding(Buffer.alloc(0))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('utf-8')
    expect(r.asciiOnly).toBe(true)
  })
})

describe('无 BOM UTF-16（奇偶 NUL / 尾部对齐 / 代理合法性）', () => {
  it('ASCII + CJK 混合 UTF-16LE → 定案 utf-16le high', () => {
    const text = 'Hello, World!\r\n第二行。'
    const r = detectEncoding(B(utf16Encode(text, 'le')))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('utf-16le')
    expect(r.confidence).toBe('high')
    expect(r.preview).toBe(text)
  })

  it('ASCII + CJK 混合 UTF-16BE → 定案 utf-16be high', () => {
    const text = 'Hello, World!\r\n第二行。'
    const r = detectEncoding(B(utf16Encode(text, 'be')))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('utf-16be')
    expect(r.confidence).toBe('high')
    expect(r.preview).toBe(text)
  })

  it('纯 ASCII UTF-16LE（无 CJK）→ utf-16le high', () => {
    const r = detectEncoding(B(utf16Encode('The quick brown fox jumps.', 'le')))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('utf-16le')
    expect(r.confidence).toBe('high')
  })

  it('含增补字符的 UTF-16LE（代理对合法）→ utf-16le high', () => {
    const r = detectEncoding(B(utf16Encode('Hi \u{1F680} there', 'le')))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('utf-16le')
    expect(r.confidence).toBe('high')
  })
})

describe('8 位编码检测', () => {
  it('UTF-8（无 BOM，简体中文 + emoji）→ utf-8 high', () => {
    const r = detectEncoding(B(utf8Encode('这本书的阅读体验很好，有经典作品与语文学习。🚀')))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('utf-8')
    expect(r.confidence).toBe('high')
    expect(r.preview).toBe('这本书的阅读体验很好，有经典作品与语文学习。🚀')
  })

  it('GB18030 简体中文句子 → gb18030 high', () => {
    const r = detectEncoding(B(GB18030_SENTENCE_BYTES))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('gb18030')
    expect(r.confidence).toBe('high')
    expect(r.preview).toBe(GB18030_SENTENCE_TEXT)
  })

  it('GB18030 四字节特征（增补字符）与 0x80=€ → gb18030 high', () => {
    const r = detectEncoding(concat(GB18030_SENTENCE_BYTES, GB18030_EURO_BYTES, GB18030_FOUR_BYTE_BYTES))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('gb18030')
    expect(r.confidence).toBe('high')
    expect(r.candidates[0].language.gb4ByteUnits).toBeGreaterThanOrEqual(1)
    expect(r.candidates[0].language.euroBytes).toBeGreaterThanOrEqual(1)
  })

  it('GB18030 四字节 BMP 字符 → 检测不抛 INTERNAL', () => {
    // 4-byte BMP [81 30 81 30] → U+0080，应被 gb18030 候选成功解码
    let caught: unknown = null
    let result: ReturnType<typeof detectEncoding>
    try {
      result = detectEncoding(B(GB18030_4BYTE_BMP_0080_BYTES))
    } catch (e) {
      caught = e
    }
    expect(caught).toBeNull()
    expect(result!.ok).toBe(true)
  })

  it('GB18030 四字节 BMP 可打印字符 → 检测不抛 INTERNAL', () => {
    let caught: unknown = null
    try {
      detectEncoding(B(GB18030_4BYTE_BMP_PRINT_BYTES))
    } catch (e) {
      caught = e
    }
    expect(caught).toBeNull()
  })

  it('Big5 繁体中文句子 → big5 high', () => {
    const r = detectEncoding(B(BIG5_SENTENCE_BYTES))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('big5')
    expect(r.confidence).toBe('high')
    expect(r.preview).toBe(BIG5_SENTENCE_TEXT)
  })

  it('Shift-JIS 日文句子（含假名）→ shift_jis high', () => {
    const r = detectEncoding(B(SHIFT_JIS_SENTENCE_BYTES))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('shift_jis')
    expect(r.confidence).toBe('high')
    expect(r.preview).toBe(SHIFT_JIS_SENTENCE_TEXT)
  })
})

describe('编码歧义与 low confidence', () => {
  it('[0xA4A4 0xA4E5]（Big5「中文」且同时是合法 GB18030 对）→ low confidence', () => {
    const r = detectEncoding(B(AMBIGUOUS_BIG5_GB_BYTES))
    expect(r.ok).toBe(true)
    expect(r.confidence).toBe('low')
    // 两个合法候选均保留
    const encs = r.candidates.map((c: { encoding: string }) => c.encoding)
    expect(encs).toContain('gb18030')
    expect(encs).toContain('big5')
    // 分差小于阈值
    const sorted = [...r.candidates].sort((a: { score: number }, b: { score: number }) => b.score - a.score)
    expect(sorted[0].score - sorted[1].score).toBeLessThan(LOW_CONFIDENCE_DIFF)
    // 无强证据时不做 BOM/ASCII/UTF-16 定案
    expect(r.detectedByBom).toBeUndefined()
    expect(r.asciiOnly).toBeUndefined()
  })

  it('候选预览存在且为对应编码的合法解码', () => {
    const r = detectEncoding(B(AMBIGUOUS_BIG5_GB_BYTES))
    expect(r.ok).toBe(true)
    // 预览按探测字节的已覆盖部分解码（探测尾部残缺不影响预览）
    for (const c of r.candidates) {
      expect(typeof c.preview).toBe('string')
      expect(c.preview.length).toBeGreaterThan(0)
    }
    // 顶部候选预览 === 完整 fatal 解码结果
    const top = r.candidates[0]
    const decoded = decodeBuffer(B(AMBIGUOUS_BIG5_GB_BYTES), top.encoding)
    expect(top.preview).toBe(decoded.text)
  })
})

describe('全部候选 fatal 失败 → DECODE_FAILED', () => {
  it('六种编码全部无法解析的字节组', () => {
    const r = detectEncoding(B(ILLEGAL_ALL_BYTES))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('DECODE_FAILED')
  })

  it('BOM 定案但内容解码失败 → DECODE_FAILED', () => {
    // UTF-8 BOM + 非法 UTF-8 内容
    const r = detectEncoding(concat(BOM_UTF8, [0xc0, 0xaf]))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('DECODE_FAILED')
  })
})

describe('预览剥离 BOM 与 previewLength', () => {
  it('预览默认按 code point 截断到 200，截断边界不切开代理对', () => {
    // 201 个 code point：66×3 + 尾 + 🚀 + 尾；截断到 200 时边界恰好落在 🚀 之后
    const text = '这本书'.repeat(66) + '尾' + '\u{1F680}' + '尾'
    expect([...text]).toHaveLength(201)
    const r = detectEncoding(B(utf8Encode(text)))
    expect(r.ok).toBe(true)
    expect(r.encoding).toBe('utf-8')
    expect([...r.preview]).toHaveLength(200)
    // 截断边界不切开代理对（🚀 完整保留为最后一个 code point）
    expect(r.preview.endsWith('\u{1F680}')).toBe(true)
    for (const ch of r.preview) {
      const c = ch.codePointAt(0) as number
      expect(c >= 0xd800 && c <= 0xdfff).toBe(false)
    }
  })

  it('previewLength 选项生效', () => {
    const r = detectEncoding(B(utf8Encode('这本书的阅读体验很好')), { previewLength: 3 })
    expect(r.ok).toBe(true)
    expect(r.preview).toBe('这本书')
  })

  it('非 BOM 路径的预览同样不包含 BOM', () => {
    const r = detectEncoding(B(GB18030_SENTENCE_BYTES))
    expect(r.ok).toBe(true)
    expect(r.preview?.startsWith('﻿')).toBe(false)
  })
})

describe('不受系统区域设置影响', () => {
  const runWithEnv = (lcAll: string | undefined, lcCtype: string | undefined) => {
    const savedAll = process.env.LC_ALL
    const savedCtype = process.env.LC_CTYPE
    try {
      if (lcAll === undefined) delete process.env.LC_ALL
      else process.env.LC_ALL = lcAll
      if (lcCtype === undefined) delete process.env.LC_CTYPE
      else process.env.LC_CTYPE = lcCtype
      return [
        detectEncoding(B(GB18030_SENTENCE_BYTES)),
        detectEncoding(B(BIG5_SENTENCE_BYTES)),
        detectEncoding(B(SHIFT_JIS_SENTENCE_BYTES)),
        detectEncoding(B(utf8Encode(UTF8_TEXT))),
        detectEncoding(B(utf16Encode('Hello 中文', 'le'))),
      ].map((r) => (r.ok ? `${r.encoding}:${r.confidence}:${r.preview}` : `FAIL:${r.code}`))
    } finally {
      if (savedAll === undefined) delete process.env.LC_ALL
      else process.env.LC_ALL = savedAll
      if (savedCtype === undefined) delete process.env.LC_CTYPE
      else process.env.LC_CTYPE = savedCtype
    }
  }

  it('不同 LC_ALL / LC_CTYPE 下检测结果完全一致', () => {
    const baseline = runWithEnv(undefined, undefined)
    const zh = runWithEnv('zh_CN.GBK', 'zh_CN.GBK')
    const ja = runWithEnv('ja_JP.SJIS', 'ja_JP.SJIS')
    const zhTW = runWithEnv('zh_TW.Big5', 'zh_TW.Big5')
    expect(zh).toEqual(baseline)
    expect(ja).toEqual(baseline)
    expect(zhTW).toEqual(baseline)
  })
})

describe('非法字节不抛 INTERNAL（正确返回 DECODE_FAILED）', () => {
  it('Big5 非法首字节 [0x80 0x41] → 不抛异常，回退到其他编码候选（若有）', () => {
    // Big5 候选被排除，gb18030 候选将 [0x80 0x41] 解码为 "€A"（合法）
    let caught: unknown = null
    let result: ReturnType<typeof detectEncoding>
    try {
      result = detectEncoding(B([0x80, 0x41]))
    } catch (e) {
      caught = e
    }
    expect(caught).toBeNull()
    expect(result!.ok).toBe(true)
  })

  it('Big5 非法首字节 [0xFF 0x41] → 不抛异常', () => {
    let caught: unknown = null
    try {
      detectEncoding(B([0xff, 0x41]))
    } catch (e) {
      caught = e
    }
    expect(caught).toBeNull()
  })

  it('GB18030 非法首字节 [0xFF 0x41] → 不抛异常', () => {
    let caught: unknown = null
    try {
      detectEncoding(B([0xff, 0x41]))
    } catch (e) {
      caught = e
    }
    expect(caught).toBeNull()
  })

  it('GB18030 非法首字节四字节 [0xFF 0x30 0x81 0x30] → 不抛异常', () => {
    let caught: unknown = null
    try {
      detectEncoding(B([0xff, 0x30, 0x81, 0x30]))
    } catch (e) {
      caught = e
    }
    expect(caught).toBeNull()
  })

  it('所有编码候选均失败时返回 {ok:false, code:DECODE_FAILED} 而非抛异常', () => {
    const r = detectEncoding(B(ILLEGAL_ALL_BYTES))
    expect(r.ok).toBe(false)
    expect(r.code).toBe('DECODE_FAILED')
  })
})

describe('检测接口输入校验', () => {
  it('非字节输入抛 INVALID_INPUT', () => {
    expect(() => detectEncoding('text' as unknown as Buffer)).toThrowError(/INVALID_INPUT/)
  })

  it('合法输入接口稳定（ok/candidates/preview 齐备）', () => {
    const r = detectEncoding(B(GB18030_SENTENCE_BYTES))
    expect(r.ok).toBe(true)
    expect(Array.isArray(r.candidates)).toBe(true)
    expect(typeof r.preview).toBe('string')
    expect(typeof r.encoding).toBe('string')
    expect(r.confidence).toMatch(/^high$|^low$/)
  })
})
