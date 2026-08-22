/**
 * tag-normalization 单元测试（Phase 17 基础层）
 *
 * 覆盖 v4 设计 §2.2 管线与 §2.4 边界：
 *  - 类型拒绝（object/array/number/boolean/null/undefined → null，不产生伪 Tag）
 *  - 双值保有（tagDisplay / tagCanonical）
 *  - Unicode：NFC、中文、日文、emoji 原样、全半角、ASCII 大小写
 *  - code point 长度（非 UTF-16 length）
 *  - 控制字符（C0/C1）
 *  - 同规范 Tag 去重并保留首个显示值
 */
import { describe, it, expect } from 'vitest'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { canonicalizeTag, processTagsList, MAX_TAG_LENGTH } =
  require('../../electron/utils/tag-normalization')

const CTRL_C0 = String.fromCharCode(0x01)
const CTRL_C1 = String.fromCharCode(0x9f)
const COMBINING_ACUTE = String.fromCharCode(0x0301)

describe('canonicalizeTag — 类型拒绝', () => {
  it('T-01: null → null', () => {
    expect(canonicalizeTag(null)).toBeNull()
  })

  it('T-02: undefined → null', () => {
    expect(canonicalizeTag(undefined)).toBeNull()
  })

  it('T-03: 数字 → null（不产生数字伪 Tag）', () => {
    expect(canonicalizeTag(123)).toBeNull()
    expect(canonicalizeTag(0)).toBeNull()
  })

  it('T-04: 布尔 → null', () => {
    expect(canonicalizeTag(true)).toBeNull()
    expect(canonicalizeTag(false)).toBeNull()
  })

  it('T-05: 对象 → null（不产生 "[object Object]"）', () => {
    expect(canonicalizeTag({})).toBeNull()
    expect(canonicalizeTag({ name: 'x' })).toBeNull()
  })

  it('T-06: 数组 → null（不产生逗号拼接字符串）', () => {
    expect(canonicalizeTag(['a', 'b'])).toBeNull()
    expect(canonicalizeTag([])).toBeNull()
  })
})

describe('canonicalizeTag — 双值保有', () => {
  it('T-07: 返回 { tagDisplay, tagCanonical }', () => {
    const r = canonicalizeTag('Hello')
    expect(r).toEqual({ tagDisplay: 'Hello', tagCanonical: 'hello' })
  })

  it('T-08: tagDisplay 保留原串大小写与全角', () => {
    const r = canonicalizeTag('ＡＢＣ')
    expect(r!.tagDisplay).toBe('ＡＢＣ')
    expect(r!.tagCanonical).toBe('abc')
  })

  it('T-09: tagDisplay 保留内部空白，tagCanonical 折叠连续空白', () => {
    const r = canonicalizeTag('a  b')
    expect(r!.tagDisplay).toBe('a  b')
    expect(r!.tagCanonical).toBe('a b')
  })
})

describe('canonicalizeTag — Unicode / 全半角 / 大小写', () => {
  it('T-10: NFC 组合（e + combining accent → é）', () => {
    const r = canonicalizeTag('e' + COMBINING_ACUTE)
    expect(r!.tagCanonical).toBe('é')
    expect(r!.tagDisplay).toBe('é')
  })

  it('T-11: 中文保留', () => {
    expect(canonicalizeTag('开放世界')!.tagCanonical).toBe('开放世界')
  })

  it('T-12: 日文保留', () => {
    expect(canonicalizeTag('音声')!.tagCanonical).toBe('音声')
  })

  it('T-13: emoji 原样保留（不做 NFKC）', () => {
    expect(canonicalizeTag('🎮')!.tagCanonical).toBe('🎮')
  })

  it('T-14: 全角 ASCII 段 → 半角', () => {
    expect(canonicalizeTag('Ｈｅｌｌｏ')!.tagCanonical).toBe('hello')
  })

  it('T-15: U+3000 全角空格 → U+0020', () => {
    expect(canonicalizeTag('Ａ　Ｂ')!.tagCanonical).toBe('a b')
  })

  it('T-16: ASCII 大写 → 小写', () => {
    expect(canonicalizeTag('HELLO WORLD')!.tagCanonical).toBe('hello world')
  })

  it('T-17: 非 ASCII 大写不折叠', () => {
    expect(canonicalizeTag('ÄBC')!.tagCanonical).toBe('Äbc')
  })
})

describe('canonicalizeTag — 长度与边界', () => {
  it('T-18: 100 code point 通过', () => {
    expect(canonicalizeTag('a'.repeat(MAX_TAG_LENGTH))).not.toBeNull()
  })

  it('T-19: 101 code point → null', () => {
    expect(canonicalizeTag('a'.repeat(MAX_TAG_LENGTH + 1))).toBeNull()
  })

  it('T-20: 100 个 emoji（200 UTF-16 单元）通过：按码点计数', () => {
    const r = canonicalizeTag('😀'.repeat(100))
    expect(r).not.toBeNull()
    // UTF-16 length 为 200，但只有 100 个 code point，未超限
    expect(r!.tagCanonical.length).toBe(200)
  })

  it('T-21: 101 个 emoji → null', () => {
    expect(canonicalizeTag('😀'.repeat(101))).toBeNull()
  })

  it('T-22: 纯空白 → null', () => {
    expect(canonicalizeTag('   ')).toBeNull()
    expect(canonicalizeTag('　　')).toBeNull() // U+3000 纯空白
  })

  it('T-23: C0 控制字符 → null', () => {
    expect(canonicalizeTag('a' + CTRL_C0 + 'b')).toBeNull()
  })

  it('T-24: C1 控制字符 → null', () => {
    expect(canonicalizeTag('a' + CTRL_C1 + 'b')).toBeNull()
  })

  it('T-25: 前后空白 trim 后仍含内部控制字符 → null', () => {
    expect(canonicalizeTag('  a' + String.fromCharCode(0x7f) + 'b  ')).toBeNull()
  })
})

describe('processTagsList — 数组处理与去重', () => {
  it('T-26: 非数组 → 0 项 0 跳过', () => {
    expect(processTagsList('not-array')).toEqual({ entries: [], skipped: 0 })
    expect(processTagsList(undefined)).toEqual({ entries: [], skipped: 0 })
    expect(processTagsList(null)).toEqual({ entries: [], skipped: 0 })
  })

  it('T-27: 混合合法字符串与非法类型，仅跳过非法项，合法项仍正常返回', () => {
    const r = processTagsList(['Good', 42, null, { x: 1 }, '  ', 'a' + CTRL_C0 + 'b', 'GOOD', '中文'])
    expect(r.entries.length).toBe(3) // good, good, 中文
    expect(r.entries.map((e: { tagCanonical: string }) => e.tagCanonical)).toEqual(['good', 'good', '中文'])
    expect(r.skipped).toBe(5) // 42, null, object, 空白, 控制字符
  })

  it('T-28: 同规范 Tag 去重并保留首个显示值（模拟主键去重）', () => {
    const r = processTagsList([' ABC ', 'abc', 'ABC'])
    // processTagsList 返回全部合法项（含重复），由索引层 PK 去重；此处模拟"保留首个"
    const firstByCanonical: Record<string, string> = {}
    for (const e of r.entries) {
      if (!(e.tagCanonical in firstByCanonical)) {
        firstByCanonical[e.tagCanonical] = e.tagDisplay
      }
    }
    expect(Object.keys(firstByCanonical)).toHaveLength(1)
    expect(firstByCanonical['abc']).toBe('ABC')
  })

  it('T-29: 同规范不同显示值并存时保留各自 tagDisplay', () => {
    const r = processTagsList(['ABC', 'abc'])
    expect(r.entries).toHaveLength(2)
    expect(r.entries[0]).toEqual({ tagDisplay: 'ABC', tagCanonical: 'abc' })
    expect(r.entries[1]).toEqual({ tagDisplay: 'abc', tagCanonical: 'abc' })
  })
})
