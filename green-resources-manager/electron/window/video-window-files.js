'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { CLASS_IMPORT_POLICY } = require('../services/import-policy')

const videoExtensions = new Set([...CLASS_IMPORT_POLICY.Video.extensions, '.ogg'])
const subtitleExtensions = new Set(['.srt', '.vtt'])
const maxSubtitleBytes = 2 * 1024 * 1024
const maxVideoBytes = 1024 ** 4
const maxEpisodes = 500
const maxTracks = 8
const samePath = (left, right) => process.platform === 'win32'
  ? path.normalize(left).toLowerCase() === path.normalize(right).toLowerCase()
  : path.normalize(left) === path.normalize(right)

async function trustedPath(input, extensions, limit) {
  if (typeof input !== 'string' || input.length > 4096 || !path.isAbsolute(input) ||
      input.includes('\0') || input.split(/[\\/]/).some(part => part === '.' || part === '..') ||
      (process.platform === 'win32' && (!/^[a-z]:[/\\]/i.test(input) || input.slice(2).includes(':')))) return null
  const normalized = path.normalize(input)
  if (extensions && !extensions.has(path.extname(normalized).toLowerCase())) return null
  try {
    let current = normalized
    while (true) {
      const stat = await fs.lstat(current)
      if (stat.isSymbolicLink()) return null
      if (current !== normalized || !extensions) {
        if (!stat.isDirectory()) return null
      } else if (!stat.isFile() || stat.size > limit) return null
      const parent = path.dirname(current)
      if (parent === current) break
      current = parent
    }
    const resolved = await fs.realpath(normalized)
    return samePath(normalized, resolved) ? resolved : null
  } catch { return null }
}

const trustedVideo = input => trustedPath(input, videoExtensions, maxVideoBytes)
const trustedDirectory = input => trustedPath(input)
const compareNames = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' }).compare

async function filesInDirectory(directory, extensions, limit) {
  const verified = await trustedDirectory(directory)
  if (!verified) return []
  const files = []
  try {
    const handle = await fs.opendir(verified)
    let inspected = 0
    for await (const entry of handle) {
      if (++inspected > 20000) break
      if (entry.isFile() && extensions.has(path.extname(entry.name).toLowerCase())) {
        files.push(path.join(verified, entry.name))
        if (files.length === limit) break
      }
    }
  } catch { return [] }
  return files.sort((a, b) => compareNames(path.basename(a), path.basename(b)))
}

async function directoryEpisodes(directory) {
  return (await filesInDirectory(directory, videoExtensions, maxEpisodes)).map(file => ({ file }))
}

async function createEpisodeQueue(anchor, scopedEntries) {
  const candidates = scopedEntries ?? await directoryEpisodes(path.dirname(anchor.file))
  const queue = new Map()
  const seenPaths = new Set()
  let activeId
  for (const candidate of [...candidates.slice(0, maxEpisodes), anchor]) {
    const file = await trustedVideo(candidate.file)
    if (!file) continue
    const key = process.platform === 'win32' ? file.toLowerCase() : file
    if (seenPaths.has(key)) continue
    seenPaths.add(key)
    const id = randomUUID()
    const current = samePath(file, anchor.file)
    queue.set(id, { ...candidate, ...(current ? anchor : {}), file, label: path.basename(file) })
    if (current) activeId = id
  }
  return { queue, activeId }
}

function timestamp(value) {
  const match = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value)
  if (!match) return NaN
  return Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000
}

function parseSubtitle(buffer, extension) {
  let content
  try { content = new TextDecoder('utf-8', { fatal: true }).decode(buffer) }
  catch {
    try { content = new TextDecoder('gb18030', { fatal: true }).decode(buffer) }
    catch { return [] }
  }
  const blocks = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n[\t ]*\n/)
  if (extension === '.vtt' && !/^WEBVTT(?:[ \t\n]|$)/.test(blocks.shift() || '')) return []
  const cues = []
  for (const block of blocks) {
    if (/^(?:NOTE(?:\s|$)|STYLE(?:\s|$)|REGION(?:\s|$))/.test(block)) continue
    const lines = block.split('\n')
    const timingIndex = lines[0]?.includes('-->') ? 0 : 1
    const timing = /^\s*(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/.exec(lines[timingIndex] || '')
    if (!timing) continue
    const start = timestamp(timing[1])
    const end = timestamp(timing[2])
    const text = lines.slice(timingIndex + 1).join('\n').replace(/<[^<>]*>/g, '').trim()
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && text) cues.push({ start, end, text })
  }
  return cues.sort((a, b) => a.start - b.start || a.end - b.end)
}

async function readSubtitle(file) {
  const verified = await trustedPath(file, subtitleExtensions, maxSubtitleBytes)
  if (!verified) return null
  try {
    const handle = await fs.open(verified, 'r')
    try {
      const stat = await handle.stat()
      const actual = await fs.lstat(verified)
      if (!stat.isFile() || stat.size > maxSubtitleBytes || actual.isSymbolicLink() ||
          stat.dev !== actual.dev || stat.ino !== actual.ino ||
          !await trustedPath(verified, subtitleExtensions, maxSubtitleBytes)) return null
      const buffer = Buffer.alloc(maxSubtitleBytes + 1)
      let bytesRead = 0
      while (bytesRead < buffer.length) {
        const chunk = await handle.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead)
        if (!chunk.bytesRead) break
        bytesRead += chunk.bytesRead
      }
      if (bytesRead > maxSubtitleBytes) return null
      const cues = parseSubtitle(buffer.subarray(0, bytesRead), path.extname(verified).toLowerCase())
      return cues.length ? { label: path.basename(verified), cues } : null
    } finally { await handle.close() }
  } catch { return null }
}

async function discoverSubtitles(video) {
  if (!await trustedVideo(video)) return []
  const caseKey = name => process.platform === 'win32' ? name.toLowerCase() : name
  const stem = caseKey(path.parse(video).name)
  const tracks = []
  const directory = path.dirname(video)
  const files = await filesInDirectory(directory, subtitleExtensions, 2000)
  for (const file of files) {
    const name = caseKey(path.parse(file).name)
    if (name !== stem && !(name.startsWith(stem + '.') && name.length > stem.length + 1)) continue
    const track = await readSubtitle(file)
    if (track) tracks.push(track)
    if (tracks.length === maxTracks) break
  }
  return tracks
}

module.exports = { createEpisodeQueue, directoryEpisodes, discoverSubtitles, readSubtitle, samePath, trustedVideo, trustedDirectory, trustedPath, parseSubtitle }
