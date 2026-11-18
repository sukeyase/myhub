/**
 * 第 20 阶段 Round 4 — 统一扩展名契约测试（§15 #19，v7 §十二）
 *
 * 覆盖：Novel.acceptedExtensions 与文件选择器、renderer 文本清单、主进程文本清单
 * （text-session-registry TEXT_EXTENSIONS 经 electron/utils/constants.js 单一来源）、
 * electron constants、classifyNovelFile 分派；允许/禁止/PDF/EPUB 分类一致；
 * 大小写与点号规范一致。全部读取真实模块，不复制生产逻辑。
 */
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { Novel } from '../configs/resources/novel'
import {
  NOVEL_IMPORT_EXTENSIONS,
  PDF_EXTENSIONS,
  EPUB_EXTENSIONS,
  TEXT_READER_EXTENSIONS,
  TEXT_READER_BLOCKED_EXTENSIONS,
  classifyNovelFile,
  normalizeExtension,
  isTextReaderExtension,
  isBlockedTextFormat,
  type NovelFileKind,
} from '../constants/novelExtensions'
import { FormField_SelectFile } from '../configs/resources/base/FormField'

const require = createRequire(import.meta.url)
const constants = require('../../electron/utils/constants')
const registry = require('../../electron/services/text-session-registry')

/** 规范断言：全部小写 + 前导点号 + 无重复 */
function assertCanonical(list: readonly string[]): void {
  const seen = new Set<string>()
  for (const ext of list) {
    expect(ext, `扩展名必须小写: ${ext}`).toBe(ext.toLowerCase())
    expect(ext, `扩展名必须含前导点号: ${ext}`).toMatch(/^\.[a-z0-9]+$/)
    expect(seen.has(ext), `扩展名重复: ${ext}`).toBe(false)
    seen.add(ext)
  }
}

describe('渲染进程清单规范', () => {
  it('NOVEL_IMPORT_EXTENSIONS 规范（小写 + 点号 + 无重复）', () => {
    assertCanonical(NOVEL_IMPORT_EXTENSIONS)
  })

  it('TEXT_READER_EXTENSIONS 规范（小写 + 点号 + 无重复）', () => {
    assertCanonical(TEXT_READER_EXTENSIONS)
  })

  it('TEXT_READER_BLOCKED_EXTENSIONS 规范且与文本清单零交集', () => {
    assertCanonical(TEXT_READER_BLOCKED_EXTENSIONS)
    const textList: readonly string[] = TEXT_READER_EXTENSIONS
    for (const ext of TEXT_READER_BLOCKED_EXTENSIONS) {
      expect(textList.includes(ext)).toBe(false)
    }
  })

  it('PDF/EPUB 分类规范且不进入文本清单', () => {
    assertCanonical(PDF_EXTENSIONS)
    assertCanonical(EPUB_EXTENSIONS)
    const textList: readonly string[] = TEXT_READER_EXTENSIONS
    const blockedList: readonly string[] = TEXT_READER_BLOCKED_EXTENSIONS
    for (const ext of [...PDF_EXTENSIONS, ...EPUB_EXTENSIONS]) {
      expect(textList.includes(ext)).toBe(false)
      expect(blockedList.includes(ext)).toBe(false)
    }
  })
})

describe('Novel.acceptedExtensions 与文件选择器', () => {
  it('acceptedExtensions === NOVEL_IMPORT_EXTENSIONS（单一来源）', () => {
    expect([...Novel.acceptedExtensions]).toEqual([...NOVEL_IMPORT_EXTENSIONS])
  })

  it('文件选择器 filter 与 acceptedExtensions 一致（无点号形式）', () => {
    const novel = new Novel()
    const field = novel.resourcePath.editType
    expect(field).toBeInstanceOf(FormField_SelectFile)
    const filters = (field as FormField_SelectFile).filters || []
    expect(filters.length).toBeGreaterThan(0)
    const pickerExts = filters.flatMap((f: { extensions?: string[] }) => f.extensions || [])
    const expected = NOVEL_IMPORT_EXTENSIONS.map((e) => e.slice(1))
    expect(pickerExts).toEqual(expected)
  })
})

describe('主进程清单与渲染进程深度一致', () => {
  it('electron constants TEXT_SESSION_FORMATS === renderer TEXT_READER_EXTENSIONS', () => {
    expect(constants.TEXT_SESSION_FORMATS).toEqual([...TEXT_READER_EXTENSIONS])
  })

  it('electron constants TEXT_BLOCKED_FORMATS === renderer TEXT_READER_BLOCKED_EXTENSIONS', () => {
    expect(constants.TEXT_BLOCKED_FORMATS).toEqual([...TEXT_READER_BLOCKED_EXTENSIONS])
  })

  it('electron constants NOVEL_IMPORT_FORMATS === renderer NOVEL_IMPORT_EXTENSIONS', () => {
    expect(constants.NOVEL_IMPORT_FORMATS).toEqual([...NOVEL_IMPORT_EXTENSIONS])
  })

  it('electron constants PDF/EPUB 分类与 renderer 一致', () => {
    expect(constants.PDF_FORMATS).toEqual([...PDF_EXTENSIONS])
    expect(constants.EPUB_FORMATS).toEqual([...EPUB_EXTENSIONS])
  })

  it('electron constants SUPPORTED_TEXT_FORMATS === 无点号导入清单', () => {
    expect(constants.SUPPORTED_TEXT_FORMATS).toEqual(
      NOVEL_IMPORT_EXTENSIONS.map((e) => e.slice(1))
    )
  })

  it('主进程 text-session-registry TEXT_EXTENSIONS === renderer TEXT_READER_EXTENSIONS', () => {
    const set: Set<string> = registry.TEXT_EXTENSIONS
    expect(set).toBeInstanceOf(Set)
    expect([...set].sort()).toEqual([...TEXT_READER_EXTENSIONS].sort())
  })

  it('MOBI/AZW/DOC 等禁止格式不进入主进程文本白名单', () => {
    const set: Set<string> = registry.TEXT_EXTENSIONS
    for (const ext of TEXT_READER_BLOCKED_EXTENSIONS) {
      expect(set.has(ext)).toBe(false)
    }
  })

  it('导入清单 ⊇ 文本 session 清单 ∩ 可导入文本格式（epub/pdf 不重复）', () => {
    const importSet = new Set<string>(NOVEL_IMPORT_EXTENSIONS)
    const textList: readonly string[] = TEXT_READER_EXTENSIONS
    for (const ext of textList) {
      // 文本 session 中可导入的格式必须出现在导入清单
      if (importSet.has(ext)) continue
      // 其余文本格式（如 json/csv/code）允许阅读但默认不列入导入清单
      expect(isTextReaderExtension(ext)).toBe(true)
    }
    // PDF/EPUB 出现在导入清单但绝不进入文本 session
    expect(importSet.has('.pdf')).toBe(true)
    expect(importSet.has('.epub')).toBe(true)
  })
})

describe('classifyNovelFile 分派（UI 阅读入口分类）', () => {
  const cases: Array<[string, NovelFileKind]> = [
    ['book.txt', 'text'],
    ['C:\\books\\novel.TXT', 'text'],
    ['README.md', 'text'],
    ['/path/to/file.markdown', 'text'],
    ['doc.pdf', 'pdf'],
    ['book.PDF', 'pdf'],
    ['novel.epub', 'epub'],
    ['novel.EPUB', 'epub'],
    ['book.mobi', 'external'],
    ['book.AZW', 'external'],
    ['book.azw3', 'external'],
    ['book.doc', 'external'],
    ['book.DOCX', 'external'],
    ['book.rtf', 'external'],
    ['unknown.xyz', 'unknown'],
    ['noextension', 'unknown'],
    ['', 'unknown'],
  ]
  for (const [input, expected] of cases) {
    it(`${input} → ${expected}`, () => {
      expect(classifyNovelFile(input)).toBe(expected)
    })
  }

  it('未知扩展名不默认识别为 TXT（回归：旧 getFileType 默认 txt）', () => {
    expect(classifyNovelFile('archive.xyz')).not.toBe('text')
    expect(classifyNovelFile('archive.xyz')).toBe('unknown')
    expect(isTextReaderExtension('archive.xyz')).toBe(false)
  })

  it('normalizeExtension 大小写/点号/路径归一', () => {
    expect(normalizeExtension('TXT')).toBe('.txt')
    expect(normalizeExtension(' .Md ')).toBe('.md')
    expect(normalizeExtension('/a/b/C.pdf')).toBe('.pdf')
    expect(normalizeExtension('C:\\x\\y.rtf')).toBe('.rtf')
    // 裸名（无扩展名路径段）→ 归一为 .noext，分类结果仍为 unknown
    expect(normalizeExtension('noext')).toBe('.noext')
    expect(classifyNovelFile('noext')).toBe('unknown')
    expect(normalizeExtension('.')).toBe('')
    expect(normalizeExtension('a.')).toBe('')
    expect(normalizeExtension('')).toBe('')
  })

  it('isBlockedTextFormat 命中禁止格式', () => {
    for (const ext of TEXT_READER_BLOCKED_EXTENSIONS) {
      expect(isBlockedTextFormat(`file${ext}`)).toBe(true)
    }
    expect(isBlockedTextFormat('book.txt')).toBe(false)
    expect(isBlockedTextFormat('book.epub')).toBe(false)
    expect(isBlockedTextFormat('book.pdf')).toBe(false)
  })
})
