/**
 * 前后端 Tag 规范化一致性 — Phase 17 Round 3 修复
 *
 * 前端 src/utils/tagCanonical.ts 与后端 electron/utils/tag-normalization.js
 * 用同一批夹具同时喂两端，断言输出完全一致（防复制漂移）。
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { canonicalizeTag as frontCanonicalize, processTagsList as frontProcess } from '../utils/tagCanonical'

const require = createRequire(import.meta.url)
const backend = require('../../electron/utils/tag-normalization')

/** 夹具：大小写、全角/半角、NFC、空白、控制字符、超长、emoji、非字符串 */
const FIXTURES: unknown[] = [
  'RPG', 'rpg', 'Rpg', 'ＲＰＧ', 'ｒｐｇ',
  '  RPG  ', 'R P G', 'R  P   G',
  '中文标签', '中文　标签', '　中文标签　',
  'é', 'é', 'É', 'É',
  '🎮遊び', '🎮 遊び',
  'a\tb', 'a\nb',
  'x'.repeat(99), 'x'.repeat(100), 'x'.repeat(101),
'\u0007bad', '\u009fctrl',
  '', '   ', '　',
  null, undefined, 42, {}, [], true,
  'A'.repeat(50) + 'Ｂ'.repeat(50),
]

describe('前后端 Tag 规范化一致性（TC）', () => {
  it('TC-01: canonicalizeTag 对同一批夹具输出完全一致（含 null）', () => {
    for (const raw of FIXTURES) {
      const front = frontCanonicalize(raw)
      const back = backend.canonicalizeTag(raw)
      expect(front, `raw=${JSON.stringify(raw)}`).toEqual(back)
    }
  })

  it('TC-02: processTagsList 对同一批夹具输出完全一致（entries + skipped）', () => {
    for (const raw of FIXTURES) {
      const front = frontProcess(Array.isArray(raw) ? raw : [raw])
      const back = backend.processTagsList(Array.isArray(raw) ? raw : [raw])
      expect(front, `raw=${JSON.stringify(raw)}`).toEqual(back)
    }
    // 混合数组
    const mixed = ['RPG', 'rpg', 'ＲＰＧ', 42, null, '', 'ok']
    expect(frontProcess(mixed)).toEqual(backend.processTagsList(mixed))
  })

  it('TC-03: canonical 值区分大小写与全角（冲突消解依据）', () => {
    expect(frontCanonicalize('RPG')!.tagCanonical).toBe('rpg')
    expect(frontCanonicalize('ｒｐｇ')!.tagCanonical).toBe('rpg')
    expect(backend.canonicalizeTag('RPG')!.tagCanonical).toBe('rpg')
    expect(backend.canonicalizeTag('ｒｐｇ')!.tagCanonical).toBe('rpg')
  })

  it('TC-04: 非 ASCII 大小写不折叠（与后端一致）', () => {
    const front = frontCanonicalize('ÄPfel')
    const back = backend.canonicalizeTag('ÄPfel')
    expect(front).toEqual(back)
    // ASCII P→p 折叠；非 ASCII Ä 原样保留
    expect(front!.tagCanonical).toBe('Äpfel')
    expect(back!.tagCanonical).toBe('Äpfel')
  })
})
