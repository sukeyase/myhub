'use strict'

const encoding = require('./text-encoding')

const WINDOW_BYTES = 64 * 1024
const MAX_CHAPTERS = 2000
const MAX_TITLE_LENGTH = 180
const activeScans = new WeakSet()
const chapterCache = new WeakMap()
const chapterPattern = /^(?:#{1,6}[ \t]+(.+?)|((?:第[零〇一二两三四五六七八九十百千万0-9０-９]{1,20}[章节卷回部集篇].{0,80}|(?:序章|楔子|引子|前言|尾声|后记|番外)(?:[\s：:、.·—-].{0,80}|[零〇一二两三四五六七八九十0-9]{1,8})?|chapter[ \t]+(?:[0-9]+|[ivxlcdm]+)(?:[\s：:、.·—-].{0,80})?)))$/iu

function chapterTitle(line) {
  const title = line.trim()
  if (title.length > MAX_TITLE_LENGTH) return null
  const match = chapterPattern.exec(title)
  return match ? (match[1] ?? match[2]).trim() : null
}

async function scanTextChapters(registry, sessionId, operation, bookmarkOffset) {
  const session = registry.requireSession(sessionId)
  if (activeScans.has(session)) return { ok: false, code: 'SCAN_BUSY' }
  activeScans.add(session)
  const check = () => {
    if (operation.cancelled || registry.getOperation(sessionId, operation.opId) !== operation || session.closed) {
      return { ok: false, code: 'READ_CANCELLED' }
    }
    return null
  }
  const checkFile = () => {
    if (session.stale) {
      for (const [recoveryToken, action] of session.actionTokens) {
        if (action.kind === 'recovery' && action.state === 'issued') return { ok: false, code: 'SESSION_STALE', recoveryToken }
      }
      return { ok: false, code: 'SESSION_STALE' }
    }
    const changed = registry.checkFingerprint(sessionId)
    return changed ? { ok: false, ...changed } : null
  }
  const bom = session.bomLength || 0
  let readPos = bom
  let pending = Buffer.alloc(0)
  let charOffset = 0
  let line = 0
  let column = 0
  let pendingCR = false
  let title = ''
  let lineAnchor = { byteOffset: 0, charOffset: 0, line: 0, column: 0 }
  let bookmark = null
  const headings = []
  const finishLine = () => {
    const text = chapterTitle(title)
    if (text && headings.length < MAX_CHAPTERS) headings.push({ text, ...lineAnchor })
    title = ''
  }
  let truncated = false
  try {
    const before = check() || checkFile()
    if (before) return before
    const cached = bookmarkOffset === undefined ? chapterCache.get(session) : undefined
    if (cached) return cached
    const fh = await registry.openFileHandleAsync(sessionId, operation)
    const buffer = Buffer.alloc(WINDOW_BYTES)
    scan: for (;;) {
      const interrupted = check()
      if (interrupted) return interrupted
      const { bytesRead } = await fh.read(buffer, 0, buffer.length, readPos)
      const afterRead = check()
      if (afterRead) return afterRead
      const start = readPos - pending.length - bom
      readPos += bytesRead
      const eof = bytesRead === 0 || readPos >= session.size
      const window = pending.length ? Buffer.concat([pending, buffer.subarray(0, bytesRead)]) : buffer.subarray(0, bytesRead)
      const units = encoding.scanEncodedUnits(window, session.encoding, { final: eof })
      if (units.failed) return { ok: false, code: 'DECODE_FAILED' }
      pending = units.incomplete ? Buffer.from(units.incomplete) : Buffer.alloc(0)
      const out = encoding.decodeEncodedUnits(units.units, window, session.encoding)
      for (let i = 0; i < out.unitCount; i++) {
        const byteOffset = start + (i === 0 ? 0 : out.byteEnds[i - 1])
        const unit = out.text.slice(out.codeUnitStarts[i], out.codeUnitStarts[i + 1] ?? out.text.length)
        if (pendingCR && unit !== '\n') {
          line += 1
          column = 0
          lineAnchor = { byteOffset, charOffset, line, column }
        }
        if (bookmarkOffset !== undefined && charOffset >= bookmarkOffset) {
          if (charOffset === bookmarkOffset) bookmark = { byteOffset, charOffset, line, column }
          break scan
        }
        const unitLength = out.codePointStarts[i + 1] - out.codePointStarts[i]
        if (unit === '\n' || unit === '\r') {
          if (!pendingCR || unit === '\r') finishLine()
          if (unit === '\n') {
            line += 1
            column = 0
            lineAnchor = { byteOffset: start + out.byteEnds[i], charOffset: charOffset + 1, line, column }
          }
        } else {
          if (title.length <= MAX_TITLE_LENGTH && bookmarkOffset === undefined) title += unit
          column += unitLength
        }
        pendingCR = unit === '\r'
        charOffset += unitLength
        if (headings.length === MAX_CHAPTERS) {
          truncated = !eof || i + 1 < out.unitCount
          break scan
        }
      }
      if (eof) {
        finishLine()
        break
      }
    }
    const after = check() || checkFile()
    if (after) return after
    const toMatch = ({ text, byteOffset, charOffset, line, column }) => {
      const position = { byteOffset, charOffset, line: line + 1, column: column + 1 }
      return {
        text, charOffset, line: position.line, column: position.column,
        anchorRef: { ...registry.allocateAnchor(sessionId, position), sessionId },
      }
    }
    if (bookmarkOffset !== undefined) {
      return bookmark ? { ok: true, bookmark: toMatch({ ...bookmark, text: '' }) } : { ok: false, code: 'INVALID_INPUT' }
    }
    const result = { ok: true, chapters: headings.map(toMatch), truncated }
    chapterCache.set(session, result)
    return result
  } catch (error) {
    const interrupted = check()
    if (interrupted) return interrupted
    throw error
  } finally {
    await registry.closeFileHandleAsync(operation)
    activeScans.delete(session)
  }
}

module.exports = { chapterTitle, scanTextChapters }
