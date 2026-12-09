'use strict'

const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const path = require('node:path')
const { CLASS_IMPORT_POLICY } = require('./import-policy')
const { parseSubtitle, trustedPath, samePath } = require('../window/video-window-files')

const MAX_BYTES = 512 * 1024
const MAX_ROWS = 2000
const sourceExtensions = new Set(CLASS_IMPORT_POLICY.Audio.extensions)
const extensions = new Set(['.lrc', '.srt', '.vtt', '.txt'])
const cleanText = value => value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 2000)

function parseAudioSidecar(buffer, extension) {
  if (extension === '.srt' || extension === '.vtt') {
    return parseSubtitle(buffer, extension)
      .map(cue => ({ time: cue.start, text: cleanText(cue.text) }))
      .filter(row => row.text)
      .slice(0, MAX_ROWS)
  }
  let content
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(buffer) }
  catch {
    try { content = new TextDecoder('gb18030', { fatal: true }).decode(buffer) }
    catch { return [] }
  }
  const rows = []
  for (const line of content.replace(/\r\n?/g, '\n').split('\n')) {
    if (extension === '.txt') {
      const text = cleanText(line)
      if (text) rows.push({ time: null, text })
    } else {
      const times = /^\s*((?:\[\d{1,5}:[0-5]\d(?:[.:]\d{1,3})?\])+)/.exec(line)
      if (!times) continue
      const text = cleanText(line.slice(times[0].length))
      if (!text) continue
      for (const match of times[1].matchAll(/\[(\d+):(\d\d)(?:[.:](\d{1,3}))?\]/g)) {
        rows.push({ time: Number(match[1]) * 60 + Number(match[2]) + Number('0.' + (match[3] || '0')), text })
        if (rows.length >= MAX_ROWS) break
      }
    }
    if (rows.length >= MAX_ROWS) break
  }
  return extension === '.lrc' ? rows.sort((left, right) => left.time - right.time) : rows
}

const caseKey = name => process.platform === 'win32' ? name.toLowerCase() : name
const sameFile = (left, right) => left.dev === right.dev && left.ino === right.ino

async function readCandidate(file, isCurrent) {
  const verified = await trustedPath(file, extensions, MAX_BYTES)
  if (!verified || !await isCurrent()) return []
  try {
    const handle = await fs.open(verified, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      const stat = await handle.stat()
      const actual = await fs.lstat(verified)
      if (!stat.isFile() || stat.size > MAX_BYTES || !sameFile(stat, actual) ||
          !await trustedPath(verified, extensions, MAX_BYTES)) return []
      const buffer = Buffer.alloc(MAX_BYTES + 1)
      let total = 0
      while (total < buffer.length) {
        const chunk = await handle.read(buffer, total, buffer.length - total, total)
        if (!chunk.bytesRead) break
        total += chunk.bytesRead
      }
      if (total > MAX_BYTES || !await trustedPath(verified, extensions, MAX_BYTES) ||
          !sameFile(stat, await fs.lstat(verified))) return []
      return parseAudioSidecar(buffer.subarray(0, total), path.extname(verified).toLowerCase())
    } finally { await handle.close() }
  } catch { return [] }
}

async function readAudioSidecar(source, isCurrent = async () => true) {
  const verified = await trustedPath(source, sourceExtensions, Number.MAX_SAFE_INTEGER)
  if (!verified) return []
  const directory = path.dirname(verified)
  const stem = caseKey(path.parse(verified).name)
  const matches = []
  try {
    const initial = await fs.lstat(verified)
    const handle = await fs.opendir(directory)
    let inspected = 0
    for await (const entry of handle) {
      if (++inspected > 20000) break
      const { name, ext } = path.parse(entry.name)
      const key = caseKey(name)
      if (entry.isFile() && extensions.has(ext.toLowerCase()) &&
          (key === stem || key.startsWith(stem + '.') && key.length > stem.length + 1)) {
        const file = path.join(directory, entry.name)
        if (!samePath(file, verified)) matches.push({ file, exact: key === stem, priority: [...extensions].indexOf(ext.toLowerCase()) })
      }
      if (matches.length >= 64) break
    }
    matches.sort((left, right) => Number(right.exact) - Number(left.exact) ||
      left.priority - right.priority || left.file.localeCompare(right.file))
    for (const { file } of matches) {
      const rows = await readCandidate(file, isCurrent)
      if (!rows.length) continue
      if (!await trustedPath(verified, sourceExtensions, Number.MAX_SAFE_INTEGER) ||
          !sameFile(initial, await fs.lstat(verified))) return []
      return rows
    }
  } catch { return [] }
  return []
}

module.exports = { parseAudioSidecar, readAudioSidecar }
