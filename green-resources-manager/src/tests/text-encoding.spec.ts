/**
 * 第 20 阶段 R1 — 统一解码基础函数测试（§15 #2）
 *
 * 覆盖：简体/繁体/日文解码；emoji 与增补字符；六种编码；
 * Big5 特殊单元最终文本严格等于规范 Unicode（非行为快照）；
 * fatal 错误；BOM 剥离；分块拼接 === 一次性解码。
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
  UTF8_EMOJI_TEXT,
  UTF8_EMOJI_BYTES,
  GB18030_EURO_BYTES,
  GB18030_FOUR_BYTE_BYTES,
  GB18030_FOUR_BYTE_TEXT,
  GB18030_4BYTE_BMP_0080_BYTES,
  GB18030_4BYTE_BMP_0081_BYTES,
  GB18030_4BYTE_BMP_PRINT_BYTES,
  GB18030_4BYTE_BMP_PRINT_TEXT,
  GB18030_4BYTE_SUPP_EMOJI_BYTES,
  GB18030_4BYTE_SUPP_EMOJI_TEXT,
  GB18030_4BYTE_SAMPLES,
  GB18030_SENTENCE_TEXT,
  GB18030_SENTENCE_BYTES,
  BIG5_SPECIAL_BYTES,
  BIG5_SPECIAL_TEXTS,
  BIG5_SENTENCE_TEXT,
  BIG5_SENTENCE_BYTES,
  BIG5_UNMAPPED_BYTES,
  SHIFT_JIS_SENTENCE_TEXT,
  SHIFT_JIS_SENTENCE_BYTES,
  SHIFT_JIS_HALFWIDTH_BYTES,
  SHIFT_JIS_HALFWIDTH_TEXT,
  UTF8_OVERLONG_2,
  UTF8_SURROGATE_3,
  UTF8_OVER_MAX,
  UTF16_LE_ISOLATED_HIGH,
  UTF16_LE_PAIR,
  UTF16_ODD_TAIL,
  GB18030_ILLEGAL_TRAIL_7F,
  SJIS_ILLEGAL_LEAD_A0,
} from './helpers/text-encoding-fixtures'

const require = createRequire(import.meta.url)
const {
  decodeBuffer,
  decodeEncodedUnits,
  scanEncodedUnits,
  normalizeEncodingName,
  detectBom,
  stripBom,
  EncodingError,
} = require('../../electron/services/text-encoding')

const B = (bytes: number[]): Buffer => Buffer.from(bytes)
const concat = (...parts: number[][]): Buffer => B(parts.flat())

describe('normalizeEncodingName 别名归一化', () => {
  it('大小写不敏感与常见别名', () => {
    expect(normalizeEncodingName('utf-8')).toBe('utf-8')
    expect(normalizeEncodingName('UTF8')).toBe('utf-8')
    expect(normalizeEncodingName('utf_8')).toBe('utf-8')
    expect(normalizeEncodingName('utf-16le')).toBe('utf-16le')
    expect(normalizeEncodingName('ucs2')).toBe('utf-16le')
    expect(normalizeEncodingName('UTF-16BE')).toBe('utf-16be')
    expect(normalizeEncodingName('unicodefffe')).toBe('utf-16be')
    expect(normalizeEncodingName('gbk')).toBe('gb18030')
    expect(normalizeEncodingName('cp936')).toBe('gb18030')
    expect(normalizeEncodingName('gb2312')).toBe('gb18030')
    expect(normalizeEncodingName('cp950')).toBe('big5')
    expect(normalizeEncodingName('shift_jis')).toBe('shift_jis')
    expect(normalizeEncodingName('cp932')).toBe('shift_jis')
    expect(normalizeEncodingName('windows-31j')).toBe('shift_jis')
  })

  it('未知编码返回 null', () => {
    expect(normalizeEncodingName('latin1')).toBeNull()
    expect(normalizeEncodingName('')).toBeNull()
    expect(normalizeEncodingName(undefined as unknown as string)).toBeNull()
    expect(normalizeEncodingName(123 as unknown as string)).toBeNull()
  })
})

describe('detectBom / stripBom', () => {
  it('识别三种受支持 BOM 与两种 UTF-32 BOM', () => {
    expect(detectBom(B(BOM_UTF8))).toEqual({ encoding: 'utf-8', length: 3 })
    expect(detectBom(B(BOM_UTF16LE))).toEqual({ encoding: 'utf-16le', length: 2 })
    expect(detectBom(B(BOM_UTF16BE))).toEqual({ encoding: 'utf-16be', length: 2 })
    expect(detectBom(B(BOM_UTF32LE))).toEqual({ encoding: 'utf-32le', length: 4 })
    expect(detectBom(B(BOM_UTF32BE))).toEqual({ encoding: 'utf-32be', length: 4 })
  })

  it('无 BOM 返回 null', () => {
    expect(detectBom(B([0x41, 0x42]))).toBeNull()
    expect(detectBom(Buffer.alloc(0))).toBeNull()
  })

  it('UTF-32LE BOM 不被误判为 UTF-16LE（FF FE 后跟 00 00）', () => {
    expect(detectBom(B(BOM_UTF32LE))?.encoding).toBe('utf-32le')
  })

  it('stripBom 剥离匹配编码的 BOM', () => {
    const r = stripBom(concat(BOM_UTF8, [0x41]), 'utf-8')
    expect(r.bomLength).toBe(3)
    expect([...r.buffer]).toEqual([0x41])
  })

  it('stripBom 不剥离不匹配编码的 BOM', () => {
    const r = stripBom(concat(BOM_UTF8, [0x41]), 'gb18030')
    expect(r.bomLength).toBe(0)
    expect([...r.buffer]).toEqual([...BOM_UTF8, 0x41])
  })

  it('stripBom 无 encoding 时按 detectBom 剥离', () => {
    const r = stripBom(concat(BOM_UTF16LE, [0x41, 0x00]))
    expect(r.bomLength).toBe(2)
  })
})

describe('decodeBuffer 六种编码正确性', () => {
  it('UTF-8：简体中文 + emoji', () => {
    const out = decodeBuffer(B(UTF8_BYTES), 'utf-8')
    expect(out.text).toBe(UTF8_TEXT)
    expect(out.encoding).toBe('utf-8')
    expect(out.bomLength).toBe(0)
  })

  it('UTF-8：增补字符（4 字节序列）', () => {
    expect(decodeBuffer(B(UTF8_EMOJI_BYTES), 'utf-8').text).toBe(UTF8_EMOJI_TEXT)
  })

  it('UTF-16LE：ASCII + CJK + 增补字符', () => {
    const text = 'Hello 中文 \u{1F680}'
    expect(decodeBuffer(B(utf16Encode(text, 'le')), 'utf-16le').text).toBe(text)
  })

  it('UTF-16BE：ASCII + CJK + 增补字符', () => {
    const text = 'Hello 中文 \u{1F680}'
    expect(decodeBuffer(B(utf16Encode(text, 'be')), 'utf-16be').text).toBe(text)
  })

  it('GB18030：简体中文句子', () => {
    const out = decodeBuffer(B(GB18030_SENTENCE_BYTES), 'gb18030')
    expect(out.text).toBe(GB18030_SENTENCE_TEXT)
  })

  it('GB18030：0x80 = € 与四字节增补字符', () => {
    expect(decodeBuffer(B(GB18030_EURO_BYTES), 'gb18030').text).toBe('€')
    const out = decodeBuffer(B(GB18030_FOUR_BYTE_BYTES), 'gb18030')
    expect(out.text).toBe(GB18030_FOUR_BYTE_TEXT)
    expect(out.unitCount).toBe(1)
  })

  it('GB18030：四字节映射到 BMP（1 code unit）', () => {
    for (const [bytes, expected] of ([
      [GB18030_4BYTE_BMP_0080_BYTES, '\u{0080}'],
      [GB18030_4BYTE_BMP_0081_BYTES, '\u{0081}'],
      [GB18030_4BYTE_BMP_PRINT_BYTES, GB18030_4BYTE_BMP_PRINT_TEXT],
    ] as [number[], string][])) {
      const out = decodeBuffer(B(bytes), 'gb18030')
      expect(out.text).toBe(expected)
      expect(out.text.length).toBe(1) // BMP → 1 UTF-16 code unit
      expect(out.unitCount).toBe(1)
    }
  })

  it('GB18030：四字节区间样本与原生 TextDecoder 逐项比对', () => {
    for (const [bytes, expected] of GB18030_4BYTE_SAMPLES) {
      const engine = decodeBuffer(B(bytes), 'gb18030')
      const native = new TextDecoder('gb18030', { fatal: true }).decode(B(bytes))
      expect(engine.text).toBe(native)
      expect(engine.text).toBe(expected)
      // 基础属性：每个样本是一个四字节编码单元
      expect(engine.unitCount).toBe(1)
    }
  })

  it('GB18030：混合四字节 BMP + 四字节增补 → codeUnitStarts/codePointStarts/byteEnds 正确', () => {
    const bytes = B([...GB18030_4BYTE_BMP_0080_BYTES, ...GB18030_FOUR_BYTE_BYTES])
    const scan = scanEncodedUnits(bytes, 'gb18030', { final: true })
    const out = decodeEncodedUnits(scan.units, bytes, 'gb18030')
    // text 含两个 code point（1 BMP + 1 增补），3 个 code unit
    expect(out.text).toBe('\u{0080}' + GB18030_FOUR_BYTE_TEXT)
    expect([...out.codeUnitStarts]).toEqual([0, 1, 3])
    expect([...out.codePointStarts]).toEqual([0, 1, 2])
    expect([...out.byteEnds]).toEqual([4, 8])
  })

  it('GB18030：混合普通单元 + 欧元号 + 四字节增补 + 双字节 CJK', () => {
    // 0x41=A（1B）+ 0x80=€（1B）+ 增补四字节 😘 + 双字节「中」
    const bytes = B([0x41, 0x80, ...GB18030_4BYTE_SUPP_EMOJI_BYTES, 0xd6, 0xd0])
    const scan = scanEncodedUnits(bytes, 'gb18030', { final: true })
    const out = decodeEncodedUnits(scan.units, bytes, 'gb18030')
    expect(out.text).toBe('A€' + GB18030_4BYTE_SUPP_EMOJI_TEXT + '中')
    expect(out.unitCount).toBe(4)
    // A(1cu) + €(1cu) + 😘(2cu) + 中(1cu) = 5 cu, 4 cp
    expect([...out.codeUnitStarts]).toEqual([0, 1, 2, 4, 5])
    expect([...out.codePointStarts]).toEqual([0, 1, 2, 3, 4])
    expect([...out.byteEnds]).toEqual([1, 2, 6, 8])
  })

  it('Big5：繁体中文句子', () => {
    const out = decodeBuffer(B(BIG5_SENTENCE_BYTES), 'big5')
    expect(out.text).toBe(BIG5_SENTENCE_TEXT)
  })

  it('Big5 特殊单元最终文本严格等于规范 Unicode 组合序列', () => {
    const out = decodeBuffer(B([...BIG5_SPECIAL_BYTES, 0xa7, 0x41]), 'big5')
    expect(out.text).toBe(BIG5_SPECIAL_TEXTS.join('') + '你')
    // 严格断言，非行为快照：每个组合序列两个 code point 两个 code unit
    expect([...out.text]).toEqual([...BIG5_SPECIAL_TEXTS.join('') + '你'])
  })

  it('Shift-JIS：日文句子（含假名）', () => {
    const out = decodeBuffer(B(SHIFT_JIS_SENTENCE_BYTES), 'shift_jis')
    expect(out.text).toBe(SHIFT_JIS_SENTENCE_TEXT)
  })

  it('Shift-JIS：半角片假名单字节单元', () => {
    const out = decodeBuffer(B(SHIFT_JIS_HALFWIDTH_BYTES), 'shift_jis')
    expect(out.text).toBe(SHIFT_JIS_HALFWIDTH_TEXT)
  })

  it('不支持的编码抛 ENCODING_UNSUPPORTED', () => {
    expect(() => decodeBuffer(B([0x41]), 'latin1')).toThrowError(/ENCODING_UNSUPPORTED/)
  })
})

describe('decodeBuffer fatal 错误', () => {
  const fatalCases: Array<[string, string, number[]]> = [
    ['UTF-8 过长编码', 'utf-8', UTF8_OVERLONG_2],
    ['UTF-8 代理区', 'utf-8', UTF8_SURROGATE_3],
    ['UTF-8 超 U+10FFFF', 'utf-8', UTF8_OVER_MAX],
    ['UTF-16 孤立高代理', 'utf-16le', UTF16_LE_ISOLATED_HIGH],
    ['UTF-16 奇数尾字节', 'utf-16le', UTF16_ODD_TAIL],
    ['UTF-16BE 奇数尾字节', 'utf-16be', UTF16_ODD_TAIL],
    ['GB18030 次字节 0x7F', 'gb18030', GB18030_ILLEGAL_TRAIL_7F],
    ['Shift-JIS 非法首字节', 'shift_jis', SJIS_ILLEGAL_LEAD_A0],
  ]

  for (const [name, enc, input] of fatalCases) {
    it(`${enc} fatal: ${name} → DECODE_FAILED`, () => {
      let caught: unknown = null
      try {
        decodeBuffer(B(input), enc)
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(EncodingError)
      expect((caught as { code?: string }).code).toBe('DECODE_FAILED')
    })
  }

  it('Big5 未映射指针（结构合法但索引无码点）→ DECODE_FAILED', () => {
    expect(() => decodeBuffer(B(BIG5_UNMAPPED_BYTES), 'big5')).toThrowError(/DECODE_FAILED/)
  })

  it('Big5 非法尾字节 → DECODE_FAILED', () => {
    expect(() => decodeBuffer(B([0xa4, 0x7f]), 'big5')).toThrowError(/DECODE_FAILED/)
  })
})

describe('BOM 剥离与 decodeBuffer', () => {
  it('UTF-8 BOM 剥离', () => {
    const out = decodeBuffer(concat(BOM_UTF8, UTF8_BYTES), 'utf-8')
    expect(out.text).toBe(UTF8_TEXT)
    expect(out.bomLength).toBe(3)
  })

  it('UTF-16LE BOM 剥离（FF FE）', () => {
    const body = utf16Encode('abc', 'le')
    const out = decodeBuffer(concat(BOM_UTF16LE, body), 'utf-16le')
    expect(out.text).toBe('abc')
    expect(out.bomLength).toBe(2)
  })

  it('UTF-16BE BOM 剥离（FE FF）', () => {
    const body = utf16Encode('abc', 'be')
    const out = decodeBuffer(concat(BOM_UTF16BE, body), 'utf-16be')
    expect(out.text).toBe('abc')
    expect(out.bomLength).toBe(2)
  })

  it('stripBom:false 保留 BOM 字符', () => {
    const out = decodeBuffer(concat(BOM_UTF8, UTF8_BYTES), 'utf-8', { stripBom: false })
    expect(out.text).toBe('﻿' + UTF8_TEXT)
    expect(out.bomLength).toBe(0)
  })

  it('内部 FF FE（非流起始）不触发 BOM 剥离（ignoreBOM）', () => {
    // utf-16le 内容中含 U+FFFE 字符（合法 BMP），不应被剥离
    const body = utf16Encode('A￾', 'le')
    const out = decodeBuffer(B(body), 'utf-16le')
    expect(out.text).toBe('A￾')
  })
})

describe('分块拼接 === 一次性解码', () => {
  const chunkedCases: Array<[string, string, number[]]> = [
    ['utf-8', '中文 🚀 测试', utf8Encode('中文 🚀 测试')],
    ['utf-16le', 'Hello 中文 \u{1F680}', utf16Encode('Hello 中文 \u{1F680}', 'le')],
    ['utf-16be', 'Hello 中文 \u{1F680}', utf16Encode('Hello 中文 \u{1F680}', 'be')],
    ['gb18030', GB18030_SENTENCE_TEXT, GB18030_SENTENCE_BYTES],
    ['gb18030', '€𠀀' + GB18030_SENTENCE_TEXT, [0x80, ...GB18030_FOUR_BYTE_BYTES, ...GB18030_SENTENCE_BYTES]],
    // 四字节 BMP + 四字节增补 混合
    ['gb18030', '\u{0080}\u{20000}', [...GB18030_4BYTE_BMP_0080_BYTES, ...GB18030_FOUR_BYTE_BYTES]],
    // 四字节 BMP 可打印字符（1 code unit）
    ['gb18030', GB18030_4BYTE_BMP_PRINT_TEXT + '中', [...GB18030_4BYTE_BMP_PRINT_BYTES, 0xd6, 0xd0]],
    // 四字节增补 emoji（2 code units）
    ['gb18030', GB18030_4BYTE_SUPP_EMOJI_TEXT + '中', [...GB18030_4BYTE_SUPP_EMOJI_BYTES, 0xd6, 0xd0]],
    ['big5', BIG5_SENTENCE_TEXT, BIG5_SENTENCE_BYTES],
    ['big5', BIG5_SPECIAL_TEXTS.join('') + '你' + BIG5_SENTENCE_TEXT, [...BIG5_SPECIAL_BYTES, 0xa7, 0x41, ...BIG5_SENTENCE_BYTES]],
    ['shift_jis', SHIFT_JIS_SENTENCE_TEXT, SHIFT_JIS_SENTENCE_BYTES],
  ]

  for (const [enc, text, bytes] of chunkedCases) {
    it(`${enc}：按 1-7 字节步长分块拼接等于一次性解码`, () => {
      const oneShot = decodeBuffer(B(bytes), enc).text
      expect(oneShot).toBe(text)
      const full = B(bytes)
      for (const step of [1, 2, 3, 5, 7]) {
        const parts: Buffer[] = []
        for (let i = 0; i < full.length; i += step) {
          parts.push(full.subarray(i, Math.min(i + step, full.length)))
        }
        // 窗口拼接：每次把上一窗口残缺字节前置到本窗口
        let pending: Buffer | null = null
        let consumed = 0 // 已消费的 full 字节数（不含 pending）
        const stitchedUnits: Array<{
          start: number
          end: number
          codePointCount: number
          special: boolean
        }> = []
        for (const part of parts) {
          const pendingLen = pending ? pending.length : 0
          const window = pending ? B([...pending, ...part]) : part
          const scan = scanEncodedUnits(window, enc)
          expect(scan.failed).toBe(false)
          // 单元偏移重映射到 full 的绝对偏移（保留 special/codePointCount）
          for (const u of scan.units) {
            stitchedUnits.push({
              start: consumed - pendingLen + u.start,
              end: consumed - pendingLen + u.end,
              codePointCount: u.codePointCount,
              special: u.special,
            })
          }
          consumed += part.length
          pending = scan.incomplete
        }
        // EOF：本用例构造的字节均为完整序列，最终不应残留残缺
        expect(pending).toBeNull()
        const stitched = decodeEncodedUnits(stitchedUnits, full, enc).text
        expect(stitched).toBe(oneShot)
        expect(stitched).toBe(text)
      }
    })
  }

  it('跨多字节单元内部切开（4 字节 UTF-8 增补字符）', () => {
    const bytes = utf8Encode('A🚀B')
    const full = B(bytes)
    // 在 4 字节序列中间切开（F0 9F 被切进第一窗口 → 2 字节残缺）
    const cut = 3
    const r1 = scanEncodedUnits(full.subarray(0, cut), 'utf-8')
    expect(r1.incomplete).toHaveLength(2)
    // 第二窗口 = 残缺前置 + 剩余字节，恢复对齐
    const window2 = B([...r1.incomplete, ...full.subarray(cut)])
    const r2 = scanEncodedUnits(window2, 'utf-8', { final: true })
    expect(r2.failed).toBe(false)
    expect(r2.units[0]).toMatchObject({ start: 0, end: 4, codePointCount: 1 })
    expect(r2.units[1]).toMatchObject({ start: 4, end: 5 })
    const all = decodeEncodedUnits(
      r1.units.concat(r2.units.map((u: { start: number; end: number }) => ({ start: u.start + cut - 2, end: u.end + cut - 2, codePointCount: 1, special: false }))),
      full,
      'utf-8'
    )
    expect(all.text).toBe('A🚀B')
  })

  it('跨 UTF-16 代理对切开', () => {
    const bytes = utf16Encode('A\u{1F680}B', 'le')
    const full = B(bytes)
    const cut = 3 // 代理对中间（低代理之后）
    const r1 = scanEncodedUnits(full.subarray(0, cut), 'utf-16le')
    expect(r1.incomplete).toHaveLength(1)
    // 第二窗口 = 残缺前置 + 剩余字节，对齐恢复
    const window2 = B([...r1.incomplete, ...full.subarray(cut)])
    const r2 = scanEncodedUnits(window2, 'utf-16le', { final: true })
    expect(r2.failed).toBe(false)
    expect(r2.units[0]).toMatchObject({ start: 0, end: 4, codePointCount: 1 })
    expect(r2.units[1]).toMatchObject({ start: 4, end: 6 })
  })
})
