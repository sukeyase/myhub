/**
 * 第 20 阶段 Round 4 — 小说/书籍扩展名统一契约（单一来源，v7 §十二）
 *
 * 所有扩展名清单以本文件为渲染进程唯一来源：
 * - NOVEL_IMPORT_EXTENSIONS：允许导入为小说/书籍资源的格式（拖拽导入检查 Novel.acceptedExtensions 与此一致）
 * - PDF_EXTENSIONS / EPUB_EXTENSIONS：PDF / EPUB 分类
 * - TEXT_READER_EXTENSIONS：允许进入文本阅读 session 的格式
 * - TEXT_READER_BLOCKED_EXTENSIONS：禁止进入文本 session、只能外部程序打开的格式
 *
 * 与主进程 text-session-registry.js（经 electron/utils/constants.js 派生）深度一致，
 * 由 extension-contract.spec.ts 锁定，禁止大小写、点号或别名漂移。
 */

/** 允许导入为小说/书籍资源的扩展名（小写，含点号） */
export const NOVEL_IMPORT_EXTENSIONS = [
  '.txt',
  '.text',
  '.md',
  '.markdown',
  '.epub',
  '.pdf',
  '.mobi',
  '.azw',
  '.azw3',
  '.doc',
  '.docx',
  '.rtf',
] as const

/** PDF 扩展名（小写，含点号） */
export const PDF_EXTENSIONS = ['.pdf'] as const

/** EPUB 扩展名（小写，含点号） */
export const EPUB_EXTENSIONS = ['.epub'] as const

/** 允许进入文本阅读 session 的扩展名（小写，含点号） */
export const TEXT_READER_EXTENSIONS = [
  '.txt',
  '.text',
  '.md',
  '.markdown',
  '.json',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.ts',
  '.jsx',
  '.tsx',
  '.csv',
  '.log',
  '.yaml',
  '.yml',
  '.ini',
  '.cfg',
  '.conf',
  '.toml',
  '.rst',
  '.tex',
  '.srt',
  '.ass',
  '.ssa',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.py',
  '.rb',
  '.java',
  '.go',
  '.rs',
  '.sh',
  '.bat',
  '.ps1',
  '.sql',
  '.r',
  '.m',
  '.swift',
  '.kt',
  '.scala',
  '.lua',
] as const

/** 明确禁止进入文本 session、只能外部程序打开的扩展名 */
export const TEXT_READER_BLOCKED_EXTENSIONS = [
  '.mobi',
  '.azw',
  '.azw3',
  '.doc',
  '.docx',
  '.rtf',
] as const

/** 全部分类中出现的扩展名（小写，含点号；去重，供契约测试与工具使用） */
export const ALL_KNOWN_EXTENSIONS: readonly string[] = [
  ...new Set<string>([
    ...NOVEL_IMPORT_EXTENSIONS,
    ...TEXT_READER_EXTENSIONS,
    ...TEXT_READER_BLOCKED_EXTENSIONS,
  ]),
]

/** 阅读文件分类（用于 UI 分派，v7 §十二） */
export type NovelFileKind = 'pdf' | 'epub' | 'text' | 'external' | 'unknown'

/** 归一化扩展名：去空白 → 转小写 → 补前导点号（无扩展名返回 ''） */
export function normalizeExtension(pathOrExt: string): string {
  if (typeof pathOrExt !== 'string') return ''
  const trimmed = pathOrExt.trim()
  if (!trimmed) return ''
  const lower = trimmed.toLowerCase()
  // 已是扩展名形态（含点号）
  if (lower.startsWith('.')) return lower === '.' ? '' : lower
  // 路径形态：取最后一段
  const lastSegment = lower.split(/[\\/]/).pop() || lower
  const idx = lastSegment.lastIndexOf('.')
  if (idx > 0 && idx < lastSegment.length - 1) return lastSegment.slice(idx)
  // 无点号的裸扩展名（如 TXT）→ 补点号
  if (/^[a-z0-9]+$/.test(lastSegment) && lastSegment.length > 0) return '.' + lastSegment
  return ''
}

/** 分类文件：PDF / EPUB / 文本 session / 外部程序 / 未知（未知不默认当 TXT） */
export function classifyNovelFile(pathOrExt: string): NovelFileKind {
  const ext = normalizeExtension(pathOrExt)
  if (!ext) return 'unknown'
  if (PDF_EXTENSIONS.includes(ext as (typeof PDF_EXTENSIONS)[number])) return 'pdf'
  if (EPUB_EXTENSIONS.includes(ext as (typeof EPUB_EXTENSIONS)[number])) return 'epub'
  if (TEXT_READER_EXTENSIONS.includes(ext as (typeof TEXT_READER_EXTENSIONS)[number])) return 'text'
  if (TEXT_READER_BLOCKED_EXTENSIONS.includes(ext as (typeof TEXT_READER_BLOCKED_EXTENSIONS)[number])) return 'external'
  return 'unknown'
}

/** 是否允许进入文本阅读 session */
export function isTextReaderExtension(pathOrExt: string): boolean {
  const ext = normalizeExtension(pathOrExt)
  return ext !== '' && TEXT_READER_EXTENSIONS.includes(ext as (typeof TEXT_READER_EXTENSIONS)[number])
}

/** 是否属于禁止进入文本 session 的格式（MOBI/AZW/AZW3/DOC/DOCX/RTF） */
export function isBlockedTextFormat(pathOrExt: string): boolean {
  const ext = normalizeExtension(pathOrExt)
  return ext !== '' && TEXT_READER_BLOCKED_EXTENSIONS.includes(ext as (typeof TEXT_READER_BLOCKED_EXTENSIONS)[number])
}
