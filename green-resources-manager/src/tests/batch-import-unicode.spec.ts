/**
 * ============================================================================
 * Unicode 文件名和标签测试（Phase 7 收尾）
 * ============================================================================
 *
 * 验证批量扫描及导入链不会破坏Unicode名称。
 * Electron/Node 文件系统返回的文件名已是 UTF-16 字符串，
 * 本测试确认 ImportCandidate → 资源创建链中不会引入乱码。
 *
 * 所有测试使用 mock 数据，不访问真实文件系统。
 */

import { describe, it, expect, vi } from 'vitest'
import {
  normalizeTags,
  normalizePathForComparison,
  extractResourceName,
  createResourceFromCandidate,
} from '../services/BatchImportService'
import { PRODUCTION_RESOURCE_CLASS_MAP } from '../configs/batchImportResourceMap'
import type { ImportCandidate } from '../types/batch-import'

// ============================================================================
// Helpers
// ============================================================================

function makeCandidate(overrides: Partial<ImportCandidate>): ImportCandidate {
  return {
    absolutePath: 'C:\\test\\file.txt',
    relativePath: 'file.txt',
    kind: 'file',
    name: 'file.txt',
    extension: '.txt',
    suggestedResourceType: null,
    ...overrides,
  }
}

function hasReplacementChar(s: string): boolean {
  return s.includes('\uFFFD') || s.includes('�')
}

// ============================================================================
// Unicode 文件名测试
// ============================================================================

describe('Unicode filenames — absolutePath / name preservation', () => {
  const desc = PRODUCTION_RESOURCE_CLASS_MAP.Novel

  it('简体中文文件名原样保留', () => {
    const c = makeCandidate({
      absolutePath: 'C:\\游戏合集\\月姬.exe',
      relativePath: '游戏合集\\月姬.exe',
      name: '月姬.exe',
      extension: '.exe',
    })
    expect(c.absolutePath).toBe('C:\\游戏合集\\月姬.exe')
    expect(hasReplacementChar(c.absolutePath)).toBe(false)
    expect(hasReplacementChar(c.name)).toBe(false)

    const r = createResourceFromCandidate(c, desc, [])
    expect(r.resourcePath.value).toBe('C:\\游戏合集\\月姬.exe')
    expect(r.name.value).toBe('月姬')
    expect(hasReplacementChar(r.resourcePath.value)).toBe(false)
    expect(hasReplacementChar(r.name.value)).toBe(false)
  })

  it('繁体中文文件名原样保留', () => {
    const c = makeCandidate({
      absolutePath: 'C:\\遊戲合集\\月姬.exe',
      relativePath: '遊戲合集\\月姬.exe',
      name: '月姬.exe',
      extension: '.exe',
    })
    expect(hasReplacementChar(c.absolutePath)).toBe(false)

    const r = createResourceFromCandidate(c, desc, [])
    expect(r.resourcePath.value).toBe('C:\\遊戲合集\\月姬.exe')
    expect(hasReplacementChar(r.resourcePath.value)).toBe(false)
  })

  it('日文文件名原样保留', () => {
    const c = makeCandidate({
      absolutePath: 'C:\\ゲーム\\月姫.exe',
      relativePath: 'ゲーム\\月姫.exe',
      name: '月姫.exe',
      extension: '.exe',
    })
    expect(hasReplacementChar(c.absolutePath)).toBe(false)

    const r = createResourceFromCandidate(c, desc, [])
    expect(r.resourcePath.value).toBe('C:\\ゲーム\\月姫.exe')
    expect(hasReplacementChar(r.resourcePath.value)).toBe(false)
  })

  it('含空格和括号的文件名', () => {
    const c = makeCandidate({
      absolutePath: 'C:\\My Games\\Game (v2.0) [Final].exe',
      relativePath: 'My Games\\Game (v2.0) [Final].exe',
      name: 'Game (v2.0) [Final].exe',
      extension: '.exe',
    })
    expect(hasReplacementChar(c.absolutePath)).toBe(false)

    const r = createResourceFromCandidate(c, PRODUCTION_RESOURCE_CLASS_MAP.Game, [])
    expect(r.resourcePath.value).toBe('C:\\My Games\\Game (v2.0) [Final].exe')
    expect(hasReplacementChar(r.resourcePath.value)).toBe(false)
  })

  it('emoji 文件名', () => {
    const c = makeCandidate({
      absolutePath: 'C:\\Games\\🎮 My Game 🎯.exe',
      relativePath: '🎮 My Game 🎯.exe',
      name: '🎮 My Game 🎯.exe',
      extension: '.exe',
    })
    expect(hasReplacementChar(c.absolutePath)).toBe(false)

    const r = createResourceFromCandidate(c, PRODUCTION_RESOURCE_CLASS_MAP.Game, [])
    expect(r.resourcePath.value).toBe('C:\\Games\\🎮 My Game 🎯.exe')
    expect(hasReplacementChar(r.resourcePath.value)).toBe(false)
  })

  it('mixed CJK + Latin filename', () => {
    const c = makeCandidate({
      absolutePath: 'D:\\アニメ\\進撃の巨人 S3 Part2.mkv',
      relativePath: 'アニメ\\進撃の巨人 S3 Part2.mkv',
      name: '進撃の巨人 S3 Part2.mkv',
      extension: '.mkv',
    })
    expect(hasReplacementChar(c.absolutePath)).toBe(false)

    const r = createResourceFromCandidate(c, PRODUCTION_RESOURCE_CLASS_MAP.Video, [])
    expect(r.resourcePath.value).toBe('D:\\アニメ\\進撃の巨人 S3 Part2.mkv')
    expect(hasReplacementChar(r.resourcePath.value)).toBe(false)
    expect(r.resourceType.value).toBe('movie')
  })
})

// ============================================================================
// Unicode 标签测试
// ============================================================================

describe('Unicode tags — no corruption through normalizeTags → resource creation', () => {
  it('简体中文标签', () => {
    const tags = ['动作', '角色扮演', '开放世界']
    const norm = normalizeTags(tags)
    expect(norm).toEqual(tags)
    expect(hasReplacementChar(norm.join(''))).toBe(false)
  })

  it('繁体中文标签', () => {
    const tags = ['動作', '角色扮演', '開放世界']
    const norm = normalizeTags(tags)
    expect(norm).toEqual(tags)
    expect(hasReplacementChar(norm.join(''))).toBe(false)
  })

  it('日文标签', () => {
    const tags = ['アクション', 'ロールプレイング', 'オープンワールド']
    const norm = normalizeTags(tags)
    expect(norm).toEqual(tags)
    expect(hasReplacementChar(norm.join(''))).toBe(false)
  })

  it('emoji 标签', () => {
    const tags = ['🔥热门', '⭐收藏', '🎮游戏']
    const norm = normalizeTags(tags)
    expect(norm).toEqual(tags)
    expect(hasReplacementChar(norm.join(''))).toBe(false)

    const c = makeCandidate({ absolutePath: 'C:\\test.exe' })
    const r = createResourceFromCandidate(c, PRODUCTION_RESOURCE_CLASS_MAP.Game, norm)
    expect(r.tags.value).toEqual(tags)
    expect(hasReplacementChar(r.tags.value.join(''))).toBe(false)
  })

  it('混合 Unicode 标签 round-trip', () => {
    const tags = ['中文', '繁體', '日本語', '🔥', 'RPG-角色']
    const norm = normalizeTags(tags)
    const c = makeCandidate({ absolutePath: 'C:\\a.exe' })
    const r = createResourceFromCandidate(c, PRODUCTION_RESOURCE_CLASS_MAP.Game, norm)
    expect(r.tags.value).toEqual(tags)
    expect(hasReplacementChar(r.tags.value.join(''))).toBe(false)
  })
})

// ============================================================================
// normalizePathForComparison — 不破坏 Unicode
// ============================================================================

describe('normalizePathForComparison — Unicode-safe', () => {
  it('CJK path lowercased without corruption', () => {
    const result = normalizePathForComparison('C:\\游戏\\月姬.EXE')
    expect(result).toBe('c:/游戏/月姬.exe')
    expect(hasReplacementChar(result)).toBe(false)
  })

  it('日语 path lowercased without corruption', () => {
    const result = normalizePathForComparison('D:\\ゲーム\\月姫.EXE')
    expect(result).toBe('d:/ゲーム/月姫.exe')
    expect(hasReplacementChar(result)).toBe(false)
  })
})
