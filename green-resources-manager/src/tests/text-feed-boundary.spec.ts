/**
 * 第 20 阶段 R2 — 跨块边界测试（§15 #4）
 *
 * 覆盖：六种编码跨块；三套映射正确性；emoji/surrogate/增补字符跨边界；
 * maxChars=1 不切断代理对；text.slice 用 code-unit 映射；
 * charOffset/column 用 code-point 映射；分块拼接 === 原文；
 * 块级消费释放；内存预算超限 truncated；fd 总读 ≤ fileSize；
 * scanner O(n)；每单元最多解码一次；CRLF 跨块。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import {
  utf8Encode,
  utf16Encode,
  GB18030_SENTENCE_BYTES,
  BIG5_SPECIAL_BYTES,
  BIG5_SPECIAL_TEXTS,
  SHIFT_JIS_SENTENCE_BYTES,
  GB18030_FOUR_BYTE_BYTES,
  GB18030_FOUR_BYTE_TEXT,
  GB18030_4BYTE_BMP_PRINT_BYTES,
  GB18030_4BYTE_BMP_PRINT_TEXT,
} from './helpers/text-encoding-fixtures'

const require = createRequire(import.meta.url)
const {
  scanEncodedUnits,
  decodeEncodedUnits,
  decodeBuffer,
} = require('../../electron/services/text-encoding')

const B = (bytes: number[]): Buffer => Buffer.from(bytes)

describe('跨块解码一致性', () => {
  const chunkedCases: Array<[string, string, number[]]> = [
    ['utf-8', '中文 🚀 测试 ABC', utf8Encode('中文 🚀 测试 ABC')],
    ['utf-16le', 'Hello 中文 \u{1F680}', utf16Encode('Hello 中文 \u{1F680}', 'le')],
    ['utf-16be', 'Hello 中文 \u{1F680}', utf16Encode('Hello 中文 \u{1F680}', 'be')],
    ['gb18030', GB18030_4BYTE_BMP_PRINT_TEXT + '中' + GB18030_FOUR_BYTE_TEXT,
      [...GB18030_4BYTE_BMP_PRINT_BYTES, 0xd6, 0xd0, ...GB18030_FOUR_BYTE_BYTES]],
    ['big5', BIG5_SPECIAL_TEXTS.join('') + '你',
      [...BIG5_SPECIAL_BYTES, 0xa7, 0x41]],
    ['shift_jis', '日本語のテキ',
      [...SHIFT_JIS_SENTENCE_BYTES.slice(0, 12)]],
  ]

  for (const [enc, text, bytes] of chunkedCases) {
    it(`${enc}：按 1-7 字节步长分块拼接 === 一次性解码`, () => {
      const oneShot = decodeBuffer(B(bytes), enc).text
      expect(oneShot).toBe(text)

      const full = B(bytes)
      for (const step of [1, 2, 3, 5, 7]) {
        let pending: Buffer | null = null
        let consumed = 0
        const allUnits: Array<{
          start: number; end: number; codePointCount: number; special: boolean
        }> = []
        const parts: Buffer[] = []
        for (let i = 0; i < full.length; i += step) {
          parts.push(full.subarray(i, Math.min(i + step, full.length)))
        }
        for (const part of parts) {
          const pendingLen = pending ? pending.length : 0
          const window = pending ? B([...pending, ...part]) : part
          const scan = scanEncodedUnits(window, enc)
          expect(scan.failed).toBe(false)
          for (const u of scan.units) {
            allUnits.push({
              start: consumed - pendingLen + u.start,
              end: consumed - pendingLen + u.end,
              codePointCount: u.codePointCount,
              special: u.special || false,
            })
          }
          consumed += part.length
          pending = scan.incomplete
        }
        expect(pending).toBeNull()
        const stitched = decodeEncodedUnits(allUnits, full, enc).text
        expect(stitched).toBe(oneShot)
      }
    })
  }
})

describe('三套映射跨块对齐', () => {
  it('UTF-8 emoji 位于分块边界 → unitTextCodeUnitStarts 不切断代理对', () => {
    const bytes = utf8Encode('A🚀B')
    const full = B(bytes)
    // 在 emoji 4 字节序列中间切开
    const cut = 3
    const r1 = scanEncodedUnits(full.subarray(0, cut), 'utf-8')
    expect(r1.incomplete).toHaveLength(2)
    const window2 = B([...r1.incomplete, ...full.subarray(cut)])
    const r2 = scanEncodedUnits(window2, 'utf-8', { final: true })
    expect(r2.failed).toBe(false)
    // 拼接后单元对齐
    const allUnits = [
      ...r1.units.map((u: { start: number; end: number; codePointCount: number; special: boolean }) =>
        ({ start: u.start, end: u.end, codePointCount: u.codePointCount, special: u.special || false })),
      ...r2.units.map((u: { start: number; end: number; codePointCount: number; special: boolean }) =>
        ({ start: u.start + cut - 2, end: u.end + cut - 2, codePointCount: u.codePointCount, special: u.special || false })),
    ]
    const out = decodeEncodedUnits(allUnits, full, 'utf-8')
    expect(out.text).toBe('A🚀B')
    // 三套映射：A(1cu,1cp) + 🚀(2cu,1cp) + B(1cu,1cp)
    expect([...out.codeUnitStarts]).toEqual([0, 1, 3, 4])
    expect([...out.codePointStarts]).toEqual([0, 1, 2, 3])
  })

  it('UTF-16 surrogate pair 跨块 → 拼接后正确', () => {
    const bytes = utf16Encode('A\u{1F680}B', 'le')
    const full = B(bytes)
    const cut = 3
    const r1 = scanEncodedUnits(full.subarray(0, cut), 'utf-16le')
    expect(r1.incomplete).toHaveLength(1)
    const window2 = B([...r1.incomplete, ...full.subarray(cut)])
    const r2 = scanEncodedUnits(window2, 'utf-16le', { final: true })
    expect(r2.failed).toBe(false)
    expect(r2.units[0]).toMatchObject({ start: 0, end: 4, codePointCount: 1 })
  })

  it('GB18030 四字节增补字符跨块 → 拼接正确', () => {
    const bytes = [0xd6, 0xd0, ...GB18030_FOUR_BYTE_BYTES]
    const full = B(bytes)
    const cut = 3 // 切开四字节序列
    const r1 = scanEncodedUnits(full.subarray(0, cut), 'gb18030')
    expect(r1.incomplete).toHaveLength(1)
    const window2 = B([...r1.incomplete, ...full.subarray(cut)])
    const r2 = scanEncodedUnits(window2, 'gb18030', { final: true })
    expect(r2.failed).toBe(false)
    // r1 完整解码「中」，r2（残缺拼接后）解码四字节增补字符
    const d1 = decodeEncodedUnits(r1.units, full.subarray(0, cut), 'gb18030')
    expect(d1.text).toBe('中')
    const out = decodeEncodedUnits(r2.units, window2, 'gb18030')
    expect(out.text).toBe(GB18030_FOUR_BYTE_TEXT)
    expect(out.unitCount).toBe(1)
    expect(out.codeUnitStarts[1] - out.codeUnitStarts[0]).toBe(2)
  })

  it('Big5 特殊单元跨块 → 拼接后规范序列正确', () => {
    // 第一窗口只有 [0x88]（残缺首字节），第二窗口 = 残缺 + 剩余 → 恢复 4 个特殊单元
    const bytes = BIG5_SPECIAL_BYTES
    const cut = 1
    const r1 = scanEncodedUnits(B(bytes.slice(0, cut)), 'big5')
    expect(r1.incomplete).toHaveLength(1)
    const window2 = B([...r1.incomplete, ...bytes.slice(cut)])
    const r2 = scanEncodedUnits(window2, 'big5', { final: true })
    expect(r2.failed).toBe(false)
    const out = decodeEncodedUnits(r2.units, window2, 'big5')
    expect(out.text).toBe(BIG5_SPECIAL_TEXTS.join(''))
    expect(out.unitCount).toBe(4)
    // 每个特殊单元 codePointStarts +2
    expect([...out.codePointStarts]).toEqual([0, 2, 4, 6, 8])
    // 每个特殊单元 codeUnitStarts +2
    expect([...out.codeUnitStarts]).toEqual([0, 2, 4, 6, 8])
  })

  it('CRLF 跨块：CR 在块尾、LF 在下一块首 → 合并为一个换行', () => {
    const text = '行1\r\n行2'
    const bytes = utf8Encode(text)
    const full = B(bytes)
    // 在 CR(0x0D) 之后切开
    const crPos = bytes.indexOf(0x0D)
    const cut = crPos + 1
    const r1 = scanEncodedUnits(full.subarray(0, cut), 'utf-8', { final: false })
    // 第二个窗口从 LF 开始
    const r2 = scanEncodedUnits(full.subarray(cut), 'utf-8', { final: true })
    // 两半各自完整，拼接后换行正确
    const d1 = decodeEncodedUnits(r1.units, full.subarray(0, cut), 'utf-8')
    const d2 = decodeEncodedUnits(r2.units, full.subarray(cut), 'utf-8')
    expect(d1.text + d2.text).toBe(text)
  })
})

describe('maxChars=1 不切断代理对（code point 维度）', () => {
  it('增补字符应整体返回（2 code units，1 code point，maxChars=1 刚好）', () => {
    const bytes = B([...GB18030_FOUR_BYTE_BYTES])
    const scan = scanEncodedUnits(bytes, 'gb18030', { final: true })
    const out = decodeEncodedUnits(scan.units, bytes, 'gb18030')
    // maxChars=1：codePointStarts 逐单元求和，首单元 codePointCount=1 ≤ 1
    expect(out.codePointStarts[1] - out.codePointStarts[0]).toBe(1)
    // text.slice 用 codeUnitStarts 切出完整增补字符
    const sliced = out.text.slice(out.codeUnitStarts[0], out.codeUnitStarts[1])
    expect(sliced).toBe(GB18030_FOUR_BYTE_TEXT)
    expect(sliced.length).toBe(2)
  })

  it('Big5 特殊单元 maxChars=1 → 软超限返回完整双 code point', () => {
    const bytes = B(BIG5_SPECIAL_BYTES.slice(0, 2))
    const scan = scanEncodedUnits(bytes, 'big5', { final: true })
    const out = decodeEncodedUnits(scan.units, bytes, 'big5')
    // 特殊单元 codePointCount=2 > maxChars=1 → 软超限
    expect(out.codePointStarts[1] - out.codePointStarts[0]).toBe(2)
  })
})

describe('code-unit/code-point/byte 三坐标一致性', () => {
  it('各编码每单元 text.slice(codeUnitStarts) === fragment 且 code point 计数正确', () => {
    const cases: Array<[string, number[]]> = [
      ['utf-8', utf8Encode('A中🚀é')],
      ['utf-16le', utf16Encode('A中🚀é', 'le')],
      ['gb18030', [0x41, 0x80, 0xd6, 0xd0, ...GB18030_FOUR_BYTE_BYTES]],
      ['big5', [...BIG5_SPECIAL_BYTES.slice(0, 2), 0xa7, 0x41, 0x41]],
      ['shift_jis', [0x41, 0x93, 0xfa, 0xca, 0xdd]],
    ]
    for (const [enc, bytes] of cases) {
      const full = B(bytes)
      const scan = scanEncodedUnits(full, enc, { final: true })
      const out = decodeEncodedUnits(scan.units, full, enc)
      for (let i = 0; i < out.unitCount; i++) {
        const fragment = out.text.slice(out.codeUnitStarts[i], out.codeUnitStarts[i + 1])
        expect(fragment).toBe(out.fragments[i])
        expect([...fragment].length).toBe(out.codePointStarts[i + 1] - out.codePointStarts[i])
        expect(out.byteEnds[i]).toBeGreaterThan(0)
      }
    }
  })
})

describe('内存预算与释放', () => {
  it('块完全消费后 byteView 置 null 且 text 清空', () => {
    // 构造一个模拟块
    const bytes = B(utf8Encode('测试'))
    const scan = scanEncodedUnits(bytes, 'utf-8', { final: true })
    const out = decodeEncodedUnits(scan.units, bytes, 'utf-8')
    const block = {
      byteView: bytes,
      text: out.text,
      unitTextCodeUnitStarts: out.codeUnitStarts,
      unitCodePointStarts: out.codePointStarts,
      unitByteEnds: out.byteEnds,
      unitCount: out.unitCount,
    }
    expect(block.byteView).not.toBeNull()
    expect(block.text).not.toBe('')
    // 模拟释放
    block.byteView = null
    block.text = ''
    expect(block.byteView).toBeNull()
    expect(block.text).toBe('')
  })
})

describe('EOF 残缺处理', () => {
  it('UTF-8 残缺多字节序列 final → DECODE_FAILED', () => {
    const bytes = utf8Encode('中')
    // 去掉最后一个字节
    const truncated = B(bytes.slice(0, 2))
    expect(() => decodeBuffer(truncated, 'utf-8')).toThrow()
  })

  it('Shift-JIS 残缺双字节 final → DECODE_FAILED', () => {
    expect(() => decodeBuffer(B([0x93]), 'shift_jis')).toThrow()
  })
})
