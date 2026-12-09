import { readerPaperThemes } from './readerPaperThemes'

export type TextBookmark = { charOffset: number; size: number; mtimeMs: number; encoding: string }
export type TextBookmarkEntry = { label: string; position: TextBookmark }
export const TEXT_BOOKMARK_LIMIT = 100
export const TEXT_READER_SETTINGS_KEY = 'myhub.txt-reader.appearance.v1'
export const textReaderFonts = ['Microsoft YaHei, sans-serif', 'SimSun, serif', 'monospace']
export const textReaderWidths = [680, 840, 1040]

export function readLocalJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

export function writeLocalJson(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // The current reader can still use its in-memory values.
  }
}

export function textBookmarkKey(resource: { resourceType: string; resourceId: string | number }) {
  const type = resource.resourceType === 'novels' ? 'novel' : resource.resourceType
  return 'myhub.txt-reader.bookmark.v1.' + JSON.stringify([type, String(resource.resourceId)])
}

export function readTextBookmarks(key: string): TextBookmarkEntry[] {
  const stored = readLocalJson(key)
  if (!Array.isArray(stored)) return []
  return stored.slice(0, TEXT_BOOKMARK_LIMIT).filter((entry): entry is TextBookmarkEntry => {
    const value = entry?.position as Partial<TextBookmark> | undefined
    return typeof entry?.label === 'string' && entry.label.length <= 80 && Boolean(value &&
      Number.isSafeInteger(value.charOffset) && value.charOffset! >= 0 &&
      Number.isSafeInteger(value.size) && value.size! >= 0 && Number.isFinite(value.mtimeMs) &&
      typeof value.encoding === 'string')
  })
}

export function readTextAppearance() {
  const value = readLocalJson(TEXT_READER_SETTINGS_KEY) as Record<string, unknown> | null
  return {
    paper: readerPaperThemes.find(theme => theme.key === value?.paper)?.key ?? '',
    fontSize: typeof value?.fontSize === 'number' && value.fontSize >= 14 && value.fontSize <= 28 ? value.fontSize : null,
    lineHeight: typeof value?.lineHeight === 'number' && value.lineHeight >= 1.5 && value.lineHeight <= 2.2 ? value.lineHeight : null,
    width: textReaderWidths.find(width => width === value?.width) ?? 840,
    fontFamily: textReaderFonts.find(font => font === value?.fontFamily) ?? '',
    indent: value?.indent === true,
  }
}

export function textParagraphs(lines: string[]) {
  const blocks: Array<{ heading: boolean; lines: string[] }> = []
  for (const line of lines) {
    const title = line.trim()
    const heading = title.length <= 180 && /^(?:#{1,6}[ \t]+.+|第[零〇一二两三四五六七八九十百千万0-9０-９]{1,20}[章节卷回部集篇].{0,80}|(?:序章|楔子|引子|前言|尾声|后记|番外)(?:[\s：:、.·—-].{0,80}|[零〇一二两三四五六七八九十0-9]{1,8})?|chapter[ \t]+(?:[0-9]+|[ivxlcdm]+)(?:[\s：:、.·—-].{0,80})?)$/iu.test(title)
    const last = blocks[blocks.length - 1]
    if (heading || !last || last.heading || !line.trim() || !last.lines[last.lines.length - 1]?.trim() || /^(?:\t| {2}|　)/u.test(line)) {
      blocks.push({ heading, lines: [line] })
    } else {
      last.lines.push(line)
    }
  }
  return blocks
}
