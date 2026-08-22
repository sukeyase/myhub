/**
 * 第 20 阶段 Round 3 — Novel 阅读字段模型测试（§15 #10）
 *
 * 覆盖：15 字段 getSaveData/fromJSON 完整往返；旧数据缺失字段兼容；
 * readProgress 0-100；数值字段有限非负整数上限；encoding 白名单；
 * textFileFingerprint 严格两键或 null；非法旧值安全回退；
 * safePick getter 调用 0 次；原型污染/危险键/symbol/accessor 拒绝；
 * 普通保存不丢失 reading-state 权威字段。
 */
import { describe, it, expect } from 'vitest'
import { Novel } from '../configs/resources/novel'
import {
  safePick,
  sanitizeNovelReadingState,
  sanitizeReadingPatch,
  sanitizeEncoding,
  sanitizeTextFileFingerprint,
  SUPPORTED_READING_ENCODINGS,
} from '../utils/novelFieldSanitize'
import type { NovelReadingState } from '../types/textReading'

const READING_KEYS = ['readProgress', 'currentPage', 'currentChapter', 'readTime', 'totalWords', 'totalChars', 'encoding', 'textFileFingerprint']
const META_KEYS = ['publisher', 'series', 'translator', 'publishDate', 'isbn', 'language', 'volume']

describe('Novel 15 字段完整往返', () => {
  it('getSaveData 包含 15 个新字段，fromJSON 还原', () => {
    const novel = new Novel()
    novel.name.value = '测试书'
    novel.readProgress.value = 42
    novel.currentPage.value = 3
    novel.currentChapter.value = 2
    novel.readTime.value = 3600
    novel.totalWords.value = 50000
    novel.totalChars.value = 60000
    novel.encoding.value = 'gb18030'
    novel.textFileFingerprint.value = { size: 12345, mtimeMs: 999 }
    novel.publisher.value = '出版社A'
    novel.series.value = '丛书B'
    novel.translator.value = '译者C'
    novel.publishDate.value = '2024-01-01'
    novel.isbn.value = '978-7-000'
    novel.language.value = 'zh-CN'
    novel.volume.value = '2'

    const data = novel.getSaveData()
    for (const key of READING_KEYS) expect(key in data).toBe(true)
    for (const key of META_KEYS) expect(key in data).toBe(true)
    expect(data.readProgress).toBe(42)
    expect(data.encoding).toBe('gb18030')
    expect(data.textFileFingerprint).toEqual({ size: 12345, mtimeMs: 999 })
    expect(data.volume).toBe('2')

    // fromJSON 往返
    const restored = Novel.fromJSON(data)
    expect(restored.readProgress.value).toBe(42)
    expect(restored.encoding.value).toBe('gb18030')
    expect(restored.textFileFingerprint.value).toEqual({ size: 12345, mtimeMs: 999 })
    expect(restored.publisher.value).toBe('出版社A')
    expect(restored.volume.value).toBe('2')
    expect(restored.name.value).toBe('测试书')
  })

  it('旧数据缺失字段兼容（fromJSON 不抛错，默认值兜底）', () => {
    const old = { id: 'n1', name: '旧书' }
    const restored = Novel.fromJSON(old)
    expect(restored.readProgress.value).toBe(0)
    expect(restored.encoding.value).toBe('auto')
    expect(restored.textFileFingerprint.value).toBeNull()
    expect(restored.publisher.value).toBeUndefined()
    // getSaveData 正常输出默认值
    const data = restored.getSaveData()
    expect(data.readProgress).toBe(0)
    expect(data.encoding).toBe('auto')
    expect(data.textFileFingerprint).toBeNull()
  })

  it('普通保存不丢失 reading-state 权威字段', () => {
    const novel = new Novel()
    novel.name.value = '书'
    novel.readProgress.value = 55
    novel.textFileFingerprint.value = { size: 1, mtimeMs: 2 }
    const data = novel.getSaveData()
    const restored = Novel.fromJSON(data)
    restored.name.value = '改名'
    const data2 = restored.getSaveData()
    expect(data2.readProgress).toBe(55)
    expect(data2.textFileFingerprint).toEqual({ size: 1, mtimeMs: 2 })
    expect(data2.name).toBe('改名')
  })

  it('运行时字段（lastRead getter）不进入 getSaveData', () => {
    const novel = new Novel()
    novel.visitedSessions.value = ['a', 'b']
    const data = novel.getSaveData()
    expect('lastRead' in data).toBe(false)
  })
})

describe('sanitize 逐字段规则', () => {
  it('readProgress 限制 0-100', () => {
    expect(sanitizeNovelReadingState({ readProgress: 150 }).readProgress).toBe(100)
    expect(sanitizeNovelReadingState({ readProgress: -5 }).readProgress).toBe(0)
    expect(sanitizeNovelReadingState({ readProgress: '50' }).readProgress).toBe(0)
  })

  it('数值字段有限非负整数上限', () => {
    const s = sanitizeNovelReadingState({ totalWords: 1e12, readTime: Infinity, totalChars: -1 })
    expect(s.totalWords).toBe(1000000000)
    expect(s.readTime).toBe(0)
    expect(s.totalChars).toBe(0)
  })

  it('encoding 仅允许白名单，非法回退 auto', () => {
    expect(sanitizeEncoding('gb18030')).toBe('gb18030')
    expect(sanitizeEncoding('utf-8')).toBe('utf-8')
    expect(sanitizeEncoding('latin1')).toBe('auto')
    expect(sanitizeEncoding(123)).toBe('auto')
    expect(SUPPORTED_READING_ENCODINGS).toContain('auto')
  })

  it('textFileFingerprint 严格两键或 null', () => {
    expect(sanitizeTextFileFingerprint({ size: 1, mtimeMs: 2 })).toEqual({ size: 1, mtimeMs: 2 })
    expect(sanitizeTextFileFingerprint(null)).toBeNull()
    expect(sanitizeTextFileFingerprint(undefined)).toBeNull()
    expect(sanitizeTextFileFingerprint({ size: 1 })).toBeNull()
    expect(sanitizeTextFileFingerprint({ size: 1, mtimeMs: 2, extra: 3 })).toBeNull()
    expect(sanitizeTextFileFingerprint('x')).toBeNull()
  })

  it('完整状态恰好 8 键', () => {
    const s = sanitizeNovelReadingState({ readProgress: 10 })
    expect(Object.keys(s)).toEqual(READING_KEYS)
  })

  it('patch 只接受 6 数值字段（encoding/fingerprint 不进 patch）', () => {
    const p = sanitizeReadingPatch({ readProgress: 10, currentPage: 2, encoding: 'big5', textFileFingerprint: { size: 1, mtimeMs: 2 } })
    expect(Object.keys(p).sort()).toEqual(['currentPage', 'readProgress'])
    expect(p.readProgress).toBe(10)
  })
})

describe('safePick 协议', () => {
  it('getter 调用次数为 0（accessor 拒绝且不调用）', () => {
    let calls = 0
    const obj: Record<string, unknown> = {}
    Object.defineProperty(obj, 'secret', {
      enumerable: true,
      get() {
        calls += 1
        return 'value'
      },
    })
    obj.safe = 'ok'
    const picked = safePick(obj) as Record<string, unknown>
    expect(picked.safe).toBe('ok')
    expect('secret' in picked).toBe(false)
    expect(calls).toBe(0)
  })

  it('symbol 拒绝', () => {
    const obj = { a: 1 }
    ;(obj as Record<symbol, unknown>)[Symbol('x')] = 2
    const picked = safePick(obj) as Record<string, unknown>
    expect(Object.keys(picked)).toEqual(['a'])
  })

  it('原型污染与危险键拒绝', () => {
    // 用 defineProperty 构造自有 __proto__ 键（字面量会设置原型，不是本测试目标）
    const obj: Record<string, unknown> = { constructor: { hacked: true }, prototype: {}, safe: 1 }
    Object.defineProperty(obj, '__proto__', { value: { polluted: true }, enumerable: true })
    const picked = safePick(obj) as Record<string, unknown>
    expect(picked.safe).toBe(1)
    expect(Object.prototype.hasOwnProperty.call(picked, '__proto__')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(picked, 'constructor')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(picked, 'prototype')).toBe(false)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('非 Object.prototype 原型拒绝', () => {
    class Custom {}
    const obj = new Custom()
    ;(obj as Record<string, unknown>).x = 1
    expect(safePick(obj)).toBeUndefined()
  })

  it('嵌套递归执行同样规则', () => {
    // accessor 嵌套在第二层（不展开，避免触发 getter）
    const inner: Record<string, unknown> = { good: 1 }
    Object.defineProperty(inner, 'bad', { enumerable: true, get: () => 'x' })
    const obj = { level1: { level2: inner } }
    const picked = safePick(obj) as Record<string, unknown> | undefined
    const l2 = (picked!.level1 as Record<string, unknown>).level2 as Record<string, unknown>
    expect(l2.good).toBe(1)
    expect('bad' in l2).toBe(false)
  })

  it('深度/键数/字符串长度/数组长度限制', () => {
    const deep = { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } }
    const picked = safePick(deep) as Record<string, unknown>
    // 深度 6 上限：超过部分为 undefined（键被丢弃）
    expect(picked.a).toBeDefined()
    const manyKeys: Record<string, number> = {}
    for (let i = 0; i < 100; i++) manyKeys[`k${i}`] = i
    const pickedMany = safePick(manyKeys, { maxKeys: 64 }) as Record<string, number>
    expect(Object.keys(pickedMany).length).toBe(64)
    const long = safePick('x'.repeat(20000)) as string
    expect(long.length).toBe(10000)
    const arr = safePick(Array.from({ length: 1000 }, (_, i) => i), { maxArrayLength: 500 }) as number[]
    expect(arr.length).toBe(500)
  })
})
