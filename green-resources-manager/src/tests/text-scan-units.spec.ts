/**
 * 第 20 阶段 R1 — 字节级编码单元扫描器测试（§15 #1）
 *
 * 覆盖：六种编码合法单元边界；全部残缺尾部组合；EOF final fatal；
 * UTF-8 非法序列（过长/孤立续字节/代理区/超 U+10FFFF）；
 * UTF-16 代理对与孤立代理；GB18030 1/2/4 字节与 0x80=€；
 * Big5 四个特殊单元（连续/混合/跨窗口/EOF → 规范序列）；
 * codePointCount 构建阶段正确；scanner O(n)；无 Buffer.byteLength 重编码路径静态断言。
 *
 * 全部使用纯 Buffer，禁止访问真实 SaveData。
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  utf8Encode,
  utf16Encode,
  GB18030_EURO_BYTES,
  GB18030_FOUR_BYTE_BYTES,
  BIG5_SPECIAL_BYTES,
  BIG5_SPECIAL_TEXTS,
  SHIFT_JIS_HALFWIDTH_BYTES,
  UTF8_OVERLONG_2,
  UTF8_OVERLONG_2B,
  UTF8_OVERLONG_3,
  UTF8_ISOLATED_CONT,
  UTF8_SURROGATE_3,
  UTF8_OVER_MAX,
  UTF8_OVER_RANGE,
  UTF16_LE_ISOLATED_HIGH,
  UTF16_LE_ISOLATED_LOW,
  UTF16_LE_PAIR,
  UTF16_ODD_TAIL,
  GB18030_ILLEGAL_TRAIL_7F,
  GB18030_4BYTE_BAD_B2,
  GB18030_4BYTE_BAD_B3,
  GB18030_4BYTE_PREFIX_INCOMPLETE,
  BIG5_ILLEGAL_TRAIL_7F,
  BIG5_ILLEGAL_TRAIL_80,
  BIG5_ILLEGAL_LEAD_80,
  BIG5_ILLEGAL_LEAD_FF,
  GB18030_ILLEGAL_LEAD_FF,
  GB18030_ILLEGAL_LEAD_FF_4BYTE,
  SJIS_ILLEGAL_LEAD_A0,
  SJIS_ILLEGAL_TRAIL_7F,
} from './helpers/text-encoding-fixtures'

const require = createRequire(import.meta.url)
const {
  scanEncodedUnits,
  decodeEncodedUnits,
  BIG5_SPECIAL,
  SUPPORTED_ENCODINGS,
  EncodingError,
} = require('../../electron/services/text-encoding')

const B = (bytes: number[]): Buffer => Buffer.from(bytes)

/** 断言扫描结果：完整单元边界 + 总覆盖等于输入长度 */
function expectFullCoverage(
  result: { units: Array<{ start: number; end: number }>; failed: boolean },
  len: number
) {
  expect(result.failed).toBe(false)
  let prev = 0
  for (const unit of result.units) {
    expect(unit.start).toBe(prev)
    expect(unit.end).toBeGreaterThan(unit.start)
    prev = unit.end
  }
  expect(prev).toBe(len)
}

describe('扫描器基础契约', () => {
  it('支持六种编码白名单', () => {
    expect(SUPPORTED_ENCODINGS).toEqual(['utf-8', 'utf-16le', 'utf-16be', 'gb18030', 'big5', 'shift_jis'])
    for (const enc of SUPPORTED_ENCODINGS) {
      const r = scanEncodedUnits(B(utf8Encode('中')), enc, { final: true })
      expect(r.encoding).toBe(enc)
      expect(typeof r.failed).toBe('boolean')
      expect(Array.isArray(r.units)).toBe(true)
    }
  })

  it('不支持的编码抛 ENCODING_UNSUPPORTED，非字节输入抛 INVALID_INPUT', () => {
    expect(() => scanEncodedUnits(B([0x41]), 'latin1')).toThrowError(EncodingError)
    expect(() => scanEncodedUnits(B([0x41]), 'latin1')).toThrowError(/ENCODING_UNSUPPORTED|不支持/)
    expect(() => scanEncodedUnits('not bytes' as unknown as Buffer, 'utf-8')).toThrowError(/INVALID_INPUT/)
  })

  it('空输入返回空单元', () => {
    for (const enc of SUPPORTED_ENCODINGS) {
      const r = scanEncodedUnits(Buffer.alloc(0), enc, { final: true })
      expect(r.failed).toBe(false)
      expect(r.units).toHaveLength(0)
      expect(r.incomplete).toBeNull()
    }
  })
})

describe('六种编码合法单元边界', () => {
  it('UTF-8：1/2/3/4 字节单元（含增补字符）', () => {
    const bytes = B(utf8Encode('A中🚀'))
    const r = scanEncodedUnits(bytes, 'utf-8', { final: true })
    expectFullCoverage(r, bytes.length)
    expect(
      r.units.map((u: { start: number; end: number; codePointCount: number }) => [u.start, u.end, u.codePointCount])
    ).toEqual([
      [0, 1, 1],
      [1, 4, 1],
      [4, 8, 1],
    ])
    // 2 字节单元（U+00E9 é）
    const r2 = scanEncodedUnits(B(utf8Encode('é')), 'utf-8', { final: true })
    expect(r2.units.map((u: { start: number; end: number }) => u.end - u.start)).toEqual([2])
  })

  it('UTF-16LE：BMP 2 字节 + 代理对 4 字节', () => {
    const bytes = B(utf16Encode('A\u{1F03C}', 'le'))
    const r = scanEncodedUnits(bytes, 'utf-16le', { final: true })
    expectFullCoverage(r, bytes.length)
    expect(r.units.map((u: { start: number; end: number; codePointCount: number }) => [u.start, u.end, u.codePointCount])).toEqual([
      [0, 2, 1],
      [2, 6, 1],
    ])
  })

  it('UTF-16BE：BMP 2 字节 + 代理对 4 字节', () => {
    const bytes = B(utf16Encode('A\u{1F03C}', 'be'))
    const r = scanEncodedUnits(bytes, 'utf-16be', { final: true })
    expectFullCoverage(r, bytes.length)
    expect(r.units.map((u: { start: number; end: number; codePointCount: number }) => [u.start, u.end, u.codePointCount])).toEqual([
      [0, 2, 1],
      [2, 6, 1],
    ])
  })

  it('GB18030：1/2/4 字节单元与 0x80=€', () => {
    const bytes = B([0x41, ...GB18030_EURO_BYTES, 0xd6, 0xd0, ...GB18030_FOUR_BYTE_BYTES])
    const r = scanEncodedUnits(bytes, 'gb18030', { final: true })
    expectFullCoverage(r, bytes.length)
    expect(r.units.map((u: { start: number; end: number }) => [u.start, u.end])).toEqual([
      [0, 1],
      [1, 2],
      [2, 4],
      [4, 8],
    ])
  })

  it('Big5：1 字节 ASCII + 2 字节双字节单元', () => {
    const bytes = B([0x41, 0xa7, 0x41])
    const r = scanEncodedUnits(bytes, 'big5', { final: true })
    expectFullCoverage(r, bytes.length)
    expect(r.units.map((u: { start: number; end: number }) => [u.start, u.end])).toEqual([
      [0, 1],
      [1, 3],
    ])
  })

  it('Shift-JIS：ASCII + 半角片假名单字节 + 双字节', () => {
    const bytes = B([0x41, ...SHIFT_JIS_HALFWIDTH_BYTES, 0x93, 0xfa])
    const r = scanEncodedUnits(bytes, 'shift_jis', { final: true })
    expectFullCoverage(r, bytes.length)
    expect(r.units.map((u: { start: number; end: number }) => [u.start, u.end])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 5],
    ])
  })
})

describe('残缺尾部组合（窗口拼接场景）', () => {
  const incompleteCases: Array<[string, number[], number, number[]]> = [
    // [编码, 输入, 期望残缺字节数, 期望残缺内容]
    ['utf-8', [0xc3], 1, [0xc3]],
    ['utf-8', [0xe4], 1, [0xe4]],
    ['utf-8', [0xe4, 0xb8], 2, [0xe4, 0xb8]],
    ['utf-8', [0xf0], 1, [0xf0]],
    ['utf-8', [0xf0, 0x9f], 2, [0xf0, 0x9f]],
    ['utf-8', [0xf0, 0x9f, 0x98], 3, [0xf0, 0x9f, 0x98]],
    ['utf-16le', [0x41], 1, [0x41]],
    ['utf-16le', [0x3c, 0xd8], 2, [0x3c, 0xd8]],
    ['utf-16be', [0x41], 1, [0x41]],
    ['utf-16be', [0xd8, 0x3c], 2, [0xd8, 0x3c]],
    ['gb18030', [0x81], 1, [0x81]],
    ['gb18030', [0x81, 0x30], 2, [0x81, 0x30]],
    ['gb18030', [0x81, 0x30, 0x82], 3, [0x81, 0x30, 0x82]],
    ['big5', [0xa4], 1, [0xa4]],
    ['big5', [0x88], 1, [0x88]],
    ['shift_jis', [0x93], 1, [0x93]],
  ]

  for (const [enc, input, inLen, inBytes] of incompleteCases) {
    it(`${enc} 残缺 [${inBytes.map((x) => x.toString(16)).join(' ')}] → 返回不完整尾部（不失败）`, () => {
      const r = scanEncodedUnits(B(input), enc)
      expect(r.failed).toBe(false)
      expect(r.errorCode).toBeNull()
      expect(r.incomplete).not.toBeNull()
      expect(r.incomplete).toHaveLength(inLen)
      expect([...r.incomplete]).toEqual(inBytes)
      expect(r.units).toHaveLength(0)
    })
  }

  it('残缺前的完整单元仍被保留', () => {
    const r = scanEncodedUnits(B(utf8Encode('中')), 'utf-8')
    expect(r.failed).toBe(false)
    expect(r.units.map((u: { start: number; end: number }) => [u.start, u.end])).toEqual([[0, 3]])
    expect(r.incomplete).toBeNull()
  })

  it('窗口拼接：残缺 + 下一窗口 = 完整单元', () => {
    const full = utf8Encode('中🚀A')
    // 在 3 字节 UTF-8 序列中间切开：前 1 字节为残缺
    const chunk1 = B(full.slice(0, 1))
    const r1 = scanEncodedUnits(chunk1, 'utf-8')
    expect(r1.incomplete).toHaveLength(1)
    const stitched = scanEncodedUnits(B([...r1.incomplete, ...full.slice(1, 4)]), 'utf-8')
    expect(stitched.failed).toBe(false)
    expect(stitched.units.map((u: { start: number; end: number }) => [u.start, u.end])).toEqual([[0, 3]])
  })
})

describe('EOF final 模式：残缺序列必须 DECODE_FAILED', () => {
  const eofCases: Array<[string, number[]]> = [
    ['utf-8', [0xc3]],
    ['utf-8', [0xe4, 0xb8]],
    ['utf-8', [0xf0, 0x9f, 0x98]],
    ['utf-16le', [0x41]],
    ['utf-16le', [0x3c, 0xd8]],
    ['utf-16be', [0x41]],
    ['utf-16be', [0xd8, 0x3c]],
    ['gb18030', [0x81]],
    ['gb18030', [0x81, 0x30]],
    ['big5', [0xa4]],
    ['shift_jis', [0x93]],
  ]

  for (const [enc, input] of eofCases) {
    it(`${enc} final 模式残缺 [${input.map((x) => x.toString(16)).join(' ')}] → DECODE_FAILED`, () => {
      const r = scanEncodedUnits(B(input), enc, { final: true })
      expect(r.failed).toBe(true)
      expect(r.errorCode).toBe('DECODE_FAILED')
      expect(r.incomplete).toBeNull()
    })
  }

  it('final 模式下不产生 incomplete 引用', () => {
    const r = scanEncodedUnits(B([0xe4, 0xb8]), 'utf-8', { final: true })
    expect(r.failed).toBe(true)
    expect(r.incomplete).toBeNull()
  })
})

describe('UTF-8 非法序列（fatal）', () => {
  const illegal: Array<[string, number[]]> = [
    ['过长编码 0xC0 0xAF', UTF8_OVERLONG_2],
    ['过长编码 0xC1 0x81', UTF8_OVERLONG_2B],
    ['孤立续字节 0x80', UTF8_ISOLATED_CONT],
    ['3 字节过长 0xE0 0x80 0x80', UTF8_OVERLONG_3],
    ['代理区 0xED 0xA0 0x80', UTF8_SURROGATE_3],
    ['超 U+10FFFF 0xF4 0x90 0x80 0x80', UTF8_OVER_MAX],
    ['0xF5 超范围', UTF8_OVER_RANGE],
  ]

  for (const [name, input] of illegal) {
    it(`UTF-8 非法：${name}`, () => {
      for (const opts of [{ final: true }, {}, { probe: true }]) {
        const r = scanEncodedUnits(B(input), 'utf-8', opts)
        expect(r.errorCode).toBe('DECODE_FAILED')
        expect(r.illegalOffset).not.toBeNull()
      }
    })
  }

  it('非法序列后不继续产生单元（单趟终止）', () => {
    const r = scanEncodedUnits(B([0x41, 0xc0, 0xaf, 0x42]), 'utf-8', { final: true })
    expect(r.failed).toBe(true)
    expect(r.illegalOffset).toBe(1)
    expect(r.units.map((u: { start: number; end: number }) => [u.start, u.end])).toEqual([[0, 1]])
  })
})

describe('UTF-16 代理对与孤立代理', () => {
  it('合法代理对为单一 4 字节单元', () => {
    const r = scanEncodedUnits(B(UTF16_LE_PAIR), 'utf-16le', { final: true })
    expectFullCoverage(r, UTF16_LE_PAIR.length)
    expect(r.units).toHaveLength(1)
    expect(r.units[0]).toMatchObject({ start: 0, end: 4, codePointCount: 1 })
  })

  it('孤立高代理 → DECODE_FAILED', () => {
    const r = scanEncodedUnits(B(UTF16_LE_ISOLATED_HIGH), 'utf-16le', { final: true })
    expect(r.failed).toBe(true)
    expect(r.errorCode).toBe('DECODE_FAILED')
  })

  it('孤立低代理 → DECODE_FAILED', () => {
    const r = scanEncodedUnits(B(UTF16_LE_ISOLATED_LOW), 'utf-16le', { final: true })
    expect(r.failed).toBe(true)
  })

  it('高代理后跟非低代理 → DECODE_FAILED', () => {
    const r = scanEncodedUnits(B([0x00, 0xd8, 0x41, 0x00]), 'utf-16le', { final: true })
    expect(r.failed).toBe(true)
    expect(r.illegalOffset).toBe(2)
  })

  it('BE 视图孤立代理同样拒绝', () => {
    const r = scanEncodedUnits(B([0xd8, 0x00, 0x00, 0xdc]), 'utf-16be', { final: true })
    expect(r.failed).toBe(true)
  })

  it('奇数尾字节 final → DECODE_FAILED，非 final → incomplete', () => {
    const rf = scanEncodedUnits(B(UTF16_ODD_TAIL), 'utf-16le', { final: true })
    expect(rf.failed).toBe(true)
    const rn = scanEncodedUnits(B(UTF16_ODD_TAIL), 'utf-16le')
    expect(rn.failed).toBe(false)
    expect(rn.incomplete).toHaveLength(1)
  })
})

describe('GB18030 结构判定', () => {
  it('次字节 0x7F 非法', () => {
    const r = scanEncodedUnits(B(GB18030_ILLEGAL_TRAIL_7F), 'gb18030', { final: true })
    expect(r.failed).toBe(true)
    expect(r.illegalOffset).toBe(1)
  })

  it('次字节 0x30-0x39 触发四字节分支（非残缺即非法）', () => {
    // [0xD6, 0x30] 只给 2 字节 → 四字节前缀残缺
    const r = scanEncodedUnits(B(GB18030_4BYTE_PREFIX_INCOMPLETE), 'gb18030')
    expect(r.failed).toBe(false)
    expect(r.incomplete).toHaveLength(2)
    // 补全但第三字节非法
    const r2 = scanEncodedUnits(B(GB18030_4BYTE_BAD_B2), 'gb18030', { final: true })
    expect(r2.failed).toBe(true)
    expect(r2.illegalOffset).toBe(2)
    // 第四字节非法（应 30-39）
    const r3 = scanEncodedUnits(B(GB18030_4BYTE_BAD_B3), 'gb18030', { final: true })
    expect(r3.failed).toBe(true)
    expect(r3.illegalOffset).toBe(3)
  })

  it('0x80 为合法单字节（€）且不进入双字节分支', () => {
    const r = scanEncodedUnits(B([...GB18030_EURO_BYTES, 0x41]), 'gb18030', { final: true })
    expect(r.failed).toBe(false)
    expect(r.units.map((u: { start: number; end: number }) => [u.start, u.end])).toEqual([
      [0, 1],
      [1, 2],
    ])
  })

  it('四字节序列正确完整解析', () => {
    const r = scanEncodedUnits(B(GB18030_FOUR_BYTE_BYTES), 'gb18030', { final: true })
    expectFullCoverage(r, GB18030_FOUR_BYTE_BYTES.length)
    expect(r.units).toHaveLength(1)
    expect(r.units[0]).toMatchObject({ start: 0, end: 4, codePointCount: 1 })
  })
})

describe('Big5 规范兼容层（四个特殊单元）', () => {
  it('四个特殊单元扫描即确定 codePointCount=2 且标记 special', () => {
    const r = scanEncodedUnits(B(BIG5_SPECIAL_BYTES), 'big5', { final: true })
    expectFullCoverage(r, BIG5_SPECIAL_BYTES.length)
    expect(r.units).toHaveLength(4)
    for (const unit of r.units) {
      expect(unit.special).toBe(true)
      expect(unit.codePointCount).toBe(2)
      expect(unit.end - unit.start).toBe(2)
    }
  })

  it('解码输出严格等于规范 Unicode 组合序列', () => {
    const bytes = B(BIG5_SPECIAL_BYTES)
    const scan = scanEncodedUnits(bytes, 'big5', { final: true })
    const out = decodeEncodedUnits(scan.units, bytes, 'big5')
    expect(out.text).toBe(BIG5_SPECIAL_TEXTS.join(''))
    // codePointCount 构建阶段：每个特殊单元 code point 前缀 +2
    expect([...out.codePointStarts]).toEqual([0, 2, 4, 6, 8])
    // code unit 前缀：每个组合序列 2 个 UTF-16 code unit
    expect([...out.codeUnitStarts]).toEqual([0, 2, 4, 6, 8])
    expect(out.text.length).toBe(8)
  })

  it('特殊单元与普通字符混合', () => {
    const bytes = B([0x88, 0x62, 0xa7, 0x41, 0x88, 0xa5, 0x41])
    const scan = scanEncodedUnits(bytes, 'big5', { final: true })
    expect(scan.units.map((u: { special: boolean; codePointCount: number }) => [u.special, u.codePointCount])).toEqual([
      [true, 2],
      [false, 1],
      [true, 2],
      [false, 1],
    ])
    const out = decodeEncodedUnits(scan.units, bytes, 'big5')
    expect(out.text).toBe(BIG5_SPECIAL_TEXTS[0] + '你' + BIG5_SPECIAL_TEXTS[3] + 'A')
    expect([...out.codePointStarts]).toEqual([0, 2, 3, 5, 6])
    expect([...out.byteEnds]).toEqual([2, 4, 6, 7])
  })

  it('跨窗口：特殊单元被字节边界切开后拼接恢复', () => {
    const bytes = BIG5_SPECIAL_BYTES
    // 在每 2 字节单元中间切开（前 1 字节），模拟任意窗口边界
    const chunkA = bytes.slice(0, 1)
    const rA = scanEncodedUnits(B(chunkA), 'big5')
    expect(rA.failed).toBe(false)
    expect(rA.incomplete).toHaveLength(1)
    const stitched = scanEncodedUnits(B([...rA.incomplete, ...bytes.slice(1)]), 'big5', { final: true })
    expect(stitched.failed).toBe(false)
    const out = decodeEncodedUnits(stitched.units, B([...rA.incomplete, ...bytes.slice(1)]), 'big5')
    expect(out.text).toBe(BIG5_SPECIAL_TEXTS.join(''))
  })

  it('EOF：残缺的特殊单元首字节 final → DECODE_FAILED', () => {
    const r = scanEncodedUnits(B([0x88]), 'big5', { final: true })
    expect(r.failed).toBe(true)
    expect(r.errorCode).toBe('DECODE_FAILED')
    expect(r.units).toHaveLength(0)
  })

  it('特殊单元值表与 v7 §2.2 完全一致', () => {
    expect([...BIG5_SPECIAL.entries()]).toEqual([
      [0x8862, 'Ê̄'],
      [0x8864, 'Ê̌'],
      [0x88a3, 'ê̄'],
      [0x88a5, 'ê̌'],
    ])
  })
})

describe('其他编码非法结构', () => {
  it('Big5 次字节 0x7F / 0x80 非法', () => {
    for (const input of [BIG5_ILLEGAL_TRAIL_7F, BIG5_ILLEGAL_TRAIL_80]) {
      const r = scanEncodedUnits(B(input), 'big5', { final: true })
      expect(r.failed).toBe(true)
    }
  })

  it('Shift-JIS 非法首字节 0xA0 与非法次字节 0x7F', () => {
    const r1 = scanEncodedUnits(B(SJIS_ILLEGAL_LEAD_A0), 'shift_jis', { final: true })
    expect(r1.failed).toBe(true)
    const r2 = scanEncodedUnits(B(SJIS_ILLEGAL_TRAIL_7F), 'shift_jis', { final: true })
    expect(r2.failed).toBe(true)
    expect(r2.illegalOffset).toBe(1)
  })

  it('Big5 非法首字节 0x80 / 0xFF（首字节须在 81-FE，v7 §2.1）', () => {
    for (const input of [BIG5_ILLEGAL_LEAD_80, BIG5_ILLEGAL_LEAD_FF]) {
      const r = scanEncodedUnits(B(input), 'big5', { final: true })
      expect(r.failed).toBe(true)
      expect(r.errorCode).toBe('DECODE_FAILED')
      expect(r.illegalOffset).toBe(0)
    }
  })

  it('Big5 单字节 0x80 立即非法而非 incomplete', () => {
    const r = scanEncodedUnits(B([0x80]), 'big5')
    expect(r.failed).toBe(true)
    expect(r.errorCode).toBe('DECODE_FAILED')
    expect(r.incomplete).toBeNull()
    // 合法首字节 0x94 单字节 → incomplete
    const r2 = scanEncodedUnits(B([0x94]), 'big5')
    expect(r2.failed).toBe(false)
    expect(r2.incomplete).toHaveLength(1)
  })

  it('GB18030 非法首字节 0xFF（首字节须 ≤ 0xFE，v7 §2.1）', () => {
    for (const input of [GB18030_ILLEGAL_LEAD_FF, GB18030_ILLEGAL_LEAD_FF_4BYTE]) {
      const r = scanEncodedUnits(B(input), 'gb18030', { final: true })
      expect(r.failed).toBe(true)
      expect(r.errorCode).toBe('DECODE_FAILED')
      expect(r.illegalOffset).toBe(0)
    }
  })

  it('Shift-JIS 0xA1-0xDF 为合法单字节（半角片假名），不视为残缺', () => {
    const r = scanEncodedUnits(B([0xa1]), 'shift_jis', { final: true })
    expect(r.failed).toBe(false)
    expect(r.units).toHaveLength(1)
    expect(r.units[0]).toMatchObject({ start: 0, end: 1 })
  })
})

describe('codePointCount 构建阶段正确性', () => {
  it('普通单元 +1、Big5 特殊单元 +2、增补字符 +1', () => {
    // GB18030：€（1）+ 中（2）+ 四字节增补（4）→ codePointStarts [0,1,2,3]
    const gbBytes = B([0x80, 0xd6, 0xd0, ...GB18030_FOUR_BYTE_BYTES])
    const gbScan = scanEncodedUnits(gbBytes, 'gb18030', { final: true })
    const gbOut = decodeEncodedUnits(gbScan.units, gbBytes, 'gb18030')
    expect([...gbOut.codePointStarts]).toEqual([0, 1, 2, 3])
    expect([...gbOut.codeUnitStarts]).toEqual([0, 1, 2, 4])
    expect([...gbOut.byteEnds]).toEqual([1, 3, 7])

    // UTF-16LE：BMP + 代理对 → codePointStarts [0,1,2]，codeUnitStarts [0,1,3]
    const u16Bytes = B(utf16Encode('A\u{1F03C}', 'le'))
    const u16Scan = scanEncodedUnits(u16Bytes, 'utf-16le', { final: true })
    const u16Out = decodeEncodedUnits(u16Scan.units, u16Bytes, 'utf-16le')
    expect([...u16Out.codePointStarts]).toEqual([0, 1, 2])
    expect([...u16Out.codeUnitStarts]).toEqual([0, 1, 3])
  })

  it('片段切片与三套映射互相对齐', () => {
    const bytes = B(utf8Encode('A中🚀'))
    const scan = scanEncodedUnits(bytes, 'utf-8', { final: true })
    const out = decodeEncodedUnits(scan.units, bytes, 'utf-8')
    for (let i = 0; i < out.unitCount; i++) {
      expect(out.text.slice(out.codeUnitStarts[i], out.codeUnitStarts[i + 1])).toBe(out.fragments[i])
      expect([...out.fragments[i]].length).toBe(out.codePointStarts[i + 1] - out.codePointStarts[i])
    }
    expect(out.text.length).toBe(out.codeUnitStarts[out.unitCount])
  })
})

describe('scanner 总输入保持 O(n)（单趟线性）', () => {
  it('4MiB 输入单趟完成且覆盖完整', () => {
    const unit = utf8Encode('中')
    const chunk = Buffer.from(unit)
    const parts: Buffer[] = []
    let total = 0
    while (total < 4 * 1024 * 1024) {
      parts.push(chunk)
      total += chunk.length
    }
    const big = Buffer.concat(parts)
    const start = Date.now()
    const r = scanEncodedUnits(big, 'utf-8', { final: true })
    const elapsed = Date.now() - start
    expect(r.failed).toBe(false)
    expect(r.units).toHaveLength(total / 3)
    expect(elapsed).toBeLessThan(3000)
    // 线性扩展抽查：2MiB 时间显著小于 4MiB 的 3 倍
    const half = big.subarray(0, 2 * 1024 * 1024)
    const s2 = Date.now()
    scanEncodedUnits(half, 'utf-8', { final: true })
    const elapsed2 = Date.now() - s2
    expect(elapsed2).toBeLessThan(elapsed * 3 + 500)
  })
})

describe('静态断言：无 Buffer.byteLength 重编码 / 无 TextEncoder 猜测偏移', () => {
  const sourcePath = path.resolve(__dirname, '../../electron/services/text-encoding.js')

  /** 剥离注释（/* ... *\/ 与 // ...）后检查代码路径 */
  function codeOnly(source: string): string {
    return source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/[^\n]*/g, '')
  }

  it('代码路径不含 Buffer.byteLength 调用（禁止 legacy 重编码求长度）', () => {
    const source = fs.readFileSync(sourcePath, 'utf8')
    expect(codeOnly(source).includes('Buffer.byteLength')).toBe(false)
  })

  it('代码路径不含 TextEncoder 实例化（禁止重新编码猜测字节偏移）', () => {
    const source = fs.readFileSync(sourcePath, 'utf8')
    expect(codeOnly(source).includes('new TextEncoder')).toBe(false)
    expect(codeOnly(source).includes('TextEncoder')).toBe(false)
  })

  it('代码路径不含对 legacy 编码的 Buffer 转换/长度调用', () => {
    const source = fs.readFileSync(sourcePath, 'utf8')
    const code = codeOnly(source)
    // 不允许任何 "…byteLength(…, 编码标签)" 形态的调用
    expect(/byteLength\s*\(\s*[^,)]*,\s*(['"])(utf|gb|big5|shift)/.test(code)).toBe(false)
  })

  it('源码存在稳定导出接口', () => {
    const source = fs.readFileSync(sourcePath, 'utf8')
    expect(source).toContain('scanEncodedUnits')
    expect(source).toContain('decodeEncodedUnits')
    expect(source).toContain('module.exports')
  })
})
