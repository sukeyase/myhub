/**
 * Phase 16: Group candidate scanner (fixed — per-episode grouping, recursive scan, DB safety)
 */
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')

const { RESOURCE_TABLES } = require('../database/resource-table-map')
const { canonicalResourceIdentity, identityToTableName } = require('../database/resource-identity')

// ============================================================================
// Scan sessions
// ============================================================================
const SESSION_TTL_MS = 300_000; const MAX_SESSIONS = 20
let scanSessions = new Map()
function evictExpiredSessions() { const now = Date.now(); for (const [id, s] of scanSessions) { if (now - s.createdAt > SESSION_TTL_MS) scanSessions.delete(id) } }
function createScanSession(owner, pageId, rootRealPath, groups) {
  evictExpiredSessions()
  if (scanSessions.size >= MAX_SESSIONS) { let o = null; for (const [id, s] of scanSessions) { if (!o || s.createdAt < o.createdAt) o = { id, createdAt: s.createdAt } }; if (o) scanSessions.delete(o.id) }
  const id = crypto.randomUUID()
  scanSessions.set(id, { id, owner, pageId, rootRealPath, createdAt: Date.now(), groups })
  return id
}
function getScanSession(id, webContentsId) {
  evictExpiredSessions(); const s = scanSessions.get(id)
  if (!s) return { ok: false, code: 'SESSION_NOT_FOUND' }
  if (s.owner.webContentsId !== webContentsId) return { ok: false, code: 'SESSION_NOT_FOUND' }
  return { ok: true, session: s }
}
function deleteScanSession(id) { scanSessions.delete(id) }
function deleteSessionsByWebContentsId(wcId) { for (const [id, s] of scanSessions) { if (s.owner.webContentsId === wcId) scanSessions.delete(id) } }
function __resetSessions() { scanSessions = new Map() }

// ============================================================================
// Path utilities
// ============================================================================
function normalizePathForComparison(inputPath) { const n = path.normalize(inputPath); return process.platform === 'win32' ? n.toLocaleLowerCase('en-US') : n }
function isPathInsideRoot(rootRealPath, candidateRealPath) { const rel = path.relative(rootRealPath, candidateRealPath); if (path.isAbsolute(rel)) return false; if (rel === '') return false; if (rel === '..') return false; if (rel.startsWith('..' + path.sep)) return false; return true }

// ============================================================================
// File type detection
// ============================================================================
const VIDEO_EXTS = new Set(['.mp4','.mkv','.avi','.mov','.wmv','.flv','.webm','.m4v','.ts','.rmvb','.mpg','.mpeg'])
const IMAGE_EXTS = new Set(['.jpg','.jpeg','.png','.gif','.webp','.bmp','.tiff','.tif'])
const SUBTITLE_EXTS = new Set(['.srt','.ass','.ssa','.sub','.vtt','.idx'])
const AUDIO_EXTS = new Set(['.mp3','.aac','.flac','.wav','.ogg','.m4a','.wma','.opus','.ac3','.dts'])
function extToResourceType(ext) { const l = ext.toLowerCase(); if (VIDEO_EXTS.has(l)) return 'video'; if (IMAGE_EXTS.has(l)) return 'singleImage'; if (AUDIO_EXTS.has(l)) return 'audio'; if (SUBTITLE_EXTS.has(l)) return 'other'; if (['.pdf','.txt','.nfo','.md','.doc','.docx','.sfv','.md5'].includes(l)) return 'other'; return null }

// ============================================================================
// Name normalization
// ============================================================================
function fullwidthToHalfwidth(s) { return s.replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ') }

/**
 * Returns { companionBaseName, episodeKey, normalizedBaseName }
 *   episodeKey: normalized identifier like "s01e01" — empty string if none detected
 */
function normalizeFilename(basename) {
  let n = basename.normalize('NFC'); n = fullwidthToHalfwidth(n)
  const lower = n.toLocaleLowerCase('en-US')
  let cleaned = lower

  // Extract season/episode patterns to episodeKey
  const seMatch = cleaned.match(/[ _.-]*(s\d{1,4}[ _.-]*e\d{1,4})/i)
  const epNumMatch = cleaned.match(/[ _.-]*(ep\d{1,4})/i)
  const jpMatch = cleaned.match(/[ _.-]*第?\s*(\d{1,4})\s*[話話集]/)
  let episodeKey = ''
  if (seMatch) episodeKey = seMatch[1].replace(/[ _.-]+/g, '').toLowerCase()
  else if (epNumMatch) episodeKey = epNumMatch[1].toLowerCase()
  else if (jpMatch) episodeKey = `ep${jpMatch[1].padStart(2, '0')}`
  else episodeKey = ''

  // Remove poster/cover for companionBaseName
  cleaned = cleaned.replace(/[ _.-]*(poster|cover|thumb|front|back|screen(shot)?\d*)$/i, '')
  cleaned = cleaned
    .replace(/[ _.-]*s\d{1,4}[ _.-]*e\d{1,4}/gi, '')
    .replace(/[ _.-]*第?\d{1,4}[集話话]/g, '')
    .replace(/[ _.-]*ep\d{1,4}/gi, '')
    .replace(/[ _.-]*episode[ _.-]*\d{1,4}/gi, '')
    .replace(/[ _.-]*\(\d{1,4}\)/g, '')
    .replace(/[ _.-]*part[ _.-]*\d{1,4}/gi, '')
    .replace(/[ _.-]*disc[ _.-]*\d{1,4}/gi, '')
    .replace(/[ _.-]*cd[ _.-]*\d{1,4}/gi, '')
    .replace(/[ _.-]*\d{1,3}$/, '')
		// Remove trailer/sample/quality/director variants so they group with main movie
		.replace(/[ _.-]*(trailer|sample|alternate|alt)$/i, '')
		.replace(/[ _.-]*(1080p|720p|4k|2160p|directors?[ _.-]*cut|extended|remaster(ed)?|uncut|unrated|hdr|sdr|bluray|web-dl|webrip|brrip)$/i, '')

  return { companionBaseName: cleaned.trim(), episodeKey, normalizedBaseName: lower }
}

// ============================================================================
// Main video scoring
// ============================================================================
function computeMainScore(videoName, companionBaseName) {
  let score = 0; const n = videoName.toLocaleLowerCase('en-US')
  if (n === companionBaseName) score += 100
  if (n.includes('trailer') || n.includes('sample')) score -= 200
  if (n.includes('alternate') || n.includes('alt')) score -= 50
  if (/1080p|4k|2160p|720p|director|extended|remaster|uncut|unrated/.test(n)) score -= 5
  score += Math.max(0, 20 - Math.floor(n.length / 5))
  return score
}

// ============================================================================
// Confidence
// ============================================================================
function computeMemberConfidence(ext, baseName, companionBaseName) {
  const el = ext.toLowerCase()
  if (VIDEO_EXTS.has(el)) return 1.0
  if (IMAGE_EXTS.has(el)) { if (baseName === companionBaseName) return 0.90; if (baseName.includes('poster') || baseName.includes('cover')) return 0.95; return 0.50 }
  if (SUBTITLE_EXTS.has(el)) { if (baseName === companionBaseName) return 0.90; if (baseName.startsWith(companionBaseName)) return 0.85; return 0.50 }
  if (AUDIO_EXTS.has(el)) { if (baseName === companionBaseName) return 0.85; if (baseName.startsWith(companionBaseName)) return 0.70; return 0.40 }
  return 0.50
}
function computeGroupConfidence(members) { if (!members.length) return 0; return Math.min(1.0, members.reduce((s, m) => s + m.roleConfidence, 0) / members.length) }
function confidenceLevel(c) { if (c >= 0.85) return 'high'; if (c >= 0.50) return 'medium'; return 'low' }

// ============================================================================
// Existing resource detection — fail on DB errors, not silently skip
// ============================================================================
function detectExistingResources(files, db) {
  if (!db) return
  // Verify trusted tables exist
  const existingTables = new Set()
  try {
    const rows = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
    for (const r of rows) existingTables.add(r.name)
  } catch (e) { throw new Error('DATABASE_ERROR') }

  const candidatePaths = new Set(files.map(f => f.fingerprint.normalizedRealPath))
  const existingByPath = new Map()

  // Preserve RESOURCE_TABLES precedence while reading and parsing each table only once.
  for (const tableName of RESOURCE_TABLES) {
    if (!existingTables.has(tableName)) continue
    let rows
    try { rows = db.prepare(`SELECT id, jsonData FROM "${tableName}" WHERE json_valid(jsonData)=1`).all() }
    catch (_) { throw new Error('DATABASE_ERROR') }
    for (const r of rows) {
      let data
      try { data = JSON.parse(r.jsonData) } catch (_) { continue }
      if (!data || typeof data !== 'object' || Array.isArray(data)) continue
      const dbPath = typeof data.resourcePath === 'string' ? data.resourcePath : ''
      const normalizedPath = normalizePathForComparison(dbPath)
      if (!candidatePaths.has(normalizedPath) || existingByPath.has(normalizedPath)) continue
      const identity = canonicalResourceIdentity(data.resourceType)
      if (!identity || identityToTableName(identity) !== tableName) continue
      existingByPath.set(normalizedPath, { identity, resourceId: r.id })
    }
  }

  // A single grouped-resource index replaces a per-candidate membership query.
  // Keep the old policy: an existing membership table is queried only if at least
  // one scanned file matched a resource, and a missing pre-migration table is fine.
  const hasExistingCandidate = existingByPath.size > 0
  const groupedResources = new Set()
  if (hasExistingCandidate && existingTables.has('media_group_members')) {
    let rows
    try { rows = db.prepare('SELECT id, resourceType, resourceId FROM media_group_members').all() }
    catch (_) { throw new Error('DATABASE_ERROR') }
    for (const row of rows) {
      if (row.resourceId != null) groupedResources.add(JSON.stringify([row.resourceType, row.resourceId]))
    }
  }

  for (const f of files) {
    const existing = existingByPath.get(f.fingerprint.normalizedRealPath)
    if (!existing) continue
    f.alreadyImported = true
    f.existingReference = { resourceType: existing.identity, resourceId: existing.resourceId }
    if (groupedResources.has(JSON.stringify([existing.identity, existing.resourceId]))) f.alreadyGrouped = true
  }
}

// ============================================================================
// Collect files recursively
// ============================================================================
const MAX_DEPTH = 8; const MAX_DIRS = 200; const MAX_FILES = 5000

function collectFiles(rootRealPath, dir, depth, warnings, state) {
  if (depth > MAX_DEPTH) return []
  const currentDir = path.join(rootRealPath, dir)
  state.dirCount++
  if (state.dirCount > MAX_DIRS) { warnings.push('超出最大目录数限制'); return [] }

  let realDir
  try { realDir = fs.realpathSync(currentDir) } catch (_) { warnings.push(`无法访问目录`); return [] }
  // Root directory itself passes; subdirectories must be inside root
  if (realDir !== rootRealPath && !isPathInsideRoot(rootRealPath, realDir)) { warnings.push(`目录逃逸`); return [] }

  let entries
  try { entries = fs.readdirSync(realDir, { withFileTypes: true }) } catch (_) { warnings.push(`目录不可读`); return [] }

  const files = []
  for (const e of entries) {
    if (e.isDirectory()) {
      const sub = collectFiles(rootRealPath, path.join(dir, e.name), depth + 1, warnings, state)
      files.push(...sub)
    } else if (e.isFile()) {
      if (state.fileCount++ > MAX_FILES) { warnings.push('超出最大文件数限制'); return files }
      const ext = path.extname(e.name)
      if (!extToResourceType(ext)) continue
      const fullPath = path.join(realDir, e.name)
      let realPath
      try { realPath = fs.realpathSync(fullPath) } catch (_) { continue }
      if (!isPathInsideRoot(rootRealPath, realPath)) { warnings.push(`路径逃逸`); continue }
      let stat
      try { stat = fs.statSync(realPath) } catch (_) { continue }
      if (!stat.isFile()) continue

      const basename = path.basename(e.name, ext)
      const relDisplay = dir ? path.join(dir, e.name) : e.name
      files.push({
        name: e.name, ext, fullPath, realPath, basename,
        resourceType: extToResourceType(ext),
        relativeDir: dir,
        fingerprint: { size: stat.size, mtimeMs: stat.mtimeMs, normalizedRealPath: normalizePathForComparison(realPath) },
        alreadyImported: false, alreadyGrouped: false, existingReference: null, ambiguous: false,
      })
    }
  }
  return files
}

// ============================================================================
// Main scan
// ============================================================================
function scanDirectory(rootRealPath, db) {
  const warnings = []
  const state = { dirCount: 0, fileCount: 0 }
  // Per-scan candidateId map: one stable candidateId per normalizedRealPath within THIS scan
  const cidMap = new Map()
  const candidateIdFor = (nrp) => {
    if (!cidMap.has(nrp)) cidMap.set(nrp, crypto.randomUUID())
    return cidMap.get(nrp)
  }

  let rootReal
  try { rootReal = fs.realpathSync(rootRealPath) } catch (_) { return { groups: [], warnings: ['根目录不存在'] } }
  const files = collectFiles(rootReal, '', 1, warnings, state)
  if (state.fileCount > MAX_FILES) warnings.push(`文件数截断在${MAX_FILES}`)
  if (!files.length) return { groups: [...new Array(0)], warnings }

  // Detect existing resources
  if (db) {
    try { detectExistingResources(files, db) } catch (e) { throw new Error('DATABASE_ERROR') }
  }

  // Group files by (relativeDir, companionBaseName)
  const dirGroups = new Map()
  for (const f of files) {
    const key = `${f.relativeDir}::${normalizeFilename(f.basename).companionBaseName}`
    if (!dirGroups.has(key)) dirGroups.set(key, [])
    dirGroups.get(key).push(f)
  }

  const candidates = []
  for (const [, members] of dirGroups) {
    const videos = members.filter(m => m.resourceType === 'video')
    const nonVideos = members.filter(m => m.resourceType !== 'video')
    if (videos.length === 0) continue

    // Group videos by episodeKey
    const episodeMap = new Map()
    for (const v of videos) {
      const { episodeKey } = normalizeFilename(v.basename)
      // When no episodeKey (standalone movie), group by companionBaseName
      // so variants (trailer, sample, 1080p) are in the same candidate group
      const { companionBaseName } = normalizeFilename(v.basename)
      const ek = episodeKey || companionBaseName
      if (!episodeMap.has(ek)) episodeMap.set(ek, [])
      episodeMap.get(ek).push(v)
    }

    for (const [epKey, epVideos] of episodeMap) {
      const { companionBaseName, episodeKey: videoEpKey } = normalizeFilename(epVideos[0].basename)

      // Score videos
      const scored = epVideos.map(v => ({ ...v, mainScore: computeMainScore(v.basename, companionBaseName) }))
      scored.sort((a, b) => {
        if (b.mainScore !== a.mainScore) return b.mainScore - a.mainScore
        return a.name.localeCompare(b.name, 'zh-CN') || a.fullPath.localeCompare(b.fullPath) || a.fingerprint.normalizedRealPath.localeCompare(b.fingerprint.normalizedRealPath)
      })
      const mainVideoId = scored[0].fingerprint.normalizedRealPath

      // Identify shared companions: no episodeKey AND not matched as episode-specific
      // (i.e. only when there are multiple episodes and the file name does not match any episode)
      // These appear in ALL episode candidate groups with the same stable candidateId.
      const sharedCompanions = nonVideos.filter(nv => {
        const { episodeKey: nvEp, companionBaseName: nvCbn } = normalizeFilename(nv.basename)
        if (nvEp) return false                    // episode-specific, not shared
        // If the file matches this episode's base name, it is a standalone-movie companion,
        // handled in the episode-specific loop — not shared
        if (!videoEpKey && nvCbn === companionBaseName) return false
        return true
      })

      // Build member candidates for this episode
      const memberCandidates = []
      for (const v of scored) {
        const isMain = v.fingerprint.normalizedRealPath === mainVideoId
        const isTrailerSample = /trailer|sample/i.test(v.name)
        // Only demote a trailer/sample main if there is at least one non-variant video to take the main role.
        // If ALL videos are trailer/sample, the top-scored one remains main (exactly one main guaranteed).
        const hasRealVideo = scored.some(x => !/trailer|sample/i.test(x.name))
        const effectiveRole = (isTrailerSample && hasRealVideo && isMain) ? 'alternateVideo' : (isMain ? 'main' : 'alternateVideo')
        memberCandidates.push({
          candidateId: candidateIdFor(v.fingerprint.normalizedRealPath), absolutePath: v.fullPath, originalRealPath: v.realPath,
          normalizedRealPath: v.fingerprint.normalizedRealPath,
          relativeDisplayPath: v.relativeDir ? path.join(v.relativeDir, v.name) : v.name,
          fingerprint: v.fingerprint, detectedResourceType: v.resourceType,
          suggestedRole: effectiveRole, roleConfidence: effectiveRole === 'main' ? 1.0 : computeMemberConfidence(v.ext, normalizeFilename(v.basename).normalizedBaseName, companionBaseName),
          alreadyImported: v.alreadyImported, alreadyGrouped: v.alreadyGrouped, ambiguous: false, existingReference: v.existingReference,
          extension: v.ext, fileSize: v.fingerprint.size,
        })
      }

      // Episode-specific non-video members (explicit episodeKey match,
      // or standalone movie companion: video has no episodeKey + names match)
      for (const nv of nonVideos) {
        const { episodeKey: nvEp, companionBaseName: nvCbn } = normalizeFilename(nv.basename)
        if (nvEp) {
          if (nvEp !== videoEpKey) continue   // belongs to a different episode
        } else {
          // No episodeKey on companion: only matches if this is a standalone movie
          // (video also has no episodeKey) and base names match
          if (videoEpKey || nvCbn !== companionBaseName) continue
        }
        const { normalizedBaseName } = normalizeFilename(nv.basename)
        const lowerName = nv.basename.toLocaleLowerCase('en-US')
        let suggestedRole
        if (nv.resourceType === 'singleImage') suggestedRole = (lowerName.includes('poster') || lowerName.includes('cover')) ? 'cover' : 'gallery'
        else if (nv.resourceType === 'other' && SUBTITLE_EXTS.has(nv.ext.toLowerCase())) suggestedRole = 'subtitle'
        else if (nv.resourceType === 'audio') suggestedRole = 'audioTrack'
        else suggestedRole = 'attachment'

        memberCandidates.push({
          candidateId: candidateIdFor(nv.fingerprint.normalizedRealPath), absolutePath: nv.fullPath, originalRealPath: nv.realPath,
          normalizedRealPath: nv.fingerprint.normalizedRealPath,
          relativeDisplayPath: nv.relativeDir ? path.join(nv.relativeDir, nv.name) : nv.name,
          fingerprint: nv.fingerprint, detectedResourceType: nv.resourceType,
          suggestedRole, roleConfidence: computeMemberConfidence(nv.ext, normalizedBaseName, companionBaseName),
          alreadyImported: nv.alreadyImported, alreadyGrouped: nv.alreadyGrouped,
          ambiguous: false, existingReference: nv.existingReference,
          extension: nv.ext, fileSize: nv.fingerprint.size,
        })
      }

      // Shared companions — appear in every episode group, same candidateId, ambiguous
      for (const sc of sharedCompanions) {
        const nrp = sc.fingerprint.normalizedRealPath
        const cid = candidateIdFor(nrp)
        const { normalizedBaseName } = normalizeFilename(sc.basename)
        memberCandidates.push({
          candidateId: cid, absolutePath: sc.fullPath, originalRealPath: sc.realPath,
          normalizedRealPath: nrp,
          relativeDisplayPath: sc.relativeDir ? path.join(sc.relativeDir, sc.name) : sc.name,
          fingerprint: sc.fingerprint, detectedResourceType: sc.resourceType,
          suggestedRole: 'cover', roleConfidence: 0.50,
          alreadyImported: sc.alreadyImported, alreadyGrouped: sc.alreadyGrouped,
          ambiguous: true, existingReference: sc.existingReference,
          extension: sc.ext, fileSize: sc.fingerprint.size,
        })
      }

      const dirLabel = members[0].relativeDir || ''
      const canonicalPath = dirLabel ? `${dirLabel}::${epKey}` : epKey
      const groupConf = computeGroupConfidence(memberCandidates)
      const displayName = path.basename(scored[0].name, path.extname(scored[0].name))

      candidates.push({
        members: memberCandidates, groupCandidateId: crypto.randomUUID(), displayName,
        canonicalGroupKey: `videos::${path.basename(rootReal)}::${canonicalPath}`,
        confidence: groupConf, confidenceLevel: confidenceLevel(groupConf),
      })
    }
  }

  return { groups: candidates, warnings }
}

// ============================================================================
// Renderer-safe projection
// ============================================================================
function toRendererCandidate(g) {
  return {
    groupCandidateId: g.groupCandidateId, displayName: g.displayName,
    members: g.members.map(m => {
      const shouldSelect = !m.alreadyGrouped && !m.ambiguous && m.roleConfidence >= 0.50
      return {
        candidateId: m.candidateId, relativeDisplayPath: m.relativeDisplayPath,
        extension: m.extension, fileSize: m.fileSize,
        suggestedRole: m.suggestedRole, roleConfidence: m.roleConfidence,
        alreadyImported: m.alreadyImported, alreadyGrouped: m.alreadyGrouped,
        ambiguous: !!m.ambiguous, selected: shouldSelect,
      }
    }),
    confidence: g.confidence, confidenceLevel: g.confidenceLevel,
  }
}

module.exports = {
  scanDirectory, toRendererCandidate,
  createScanSession, getScanSession, deleteScanSession, deleteSessionsByWebContentsId, __resetSessions,
  normalizePathForComparison, isPathInsideRoot, normalizeFilename,
  extToResourceType, computeMainScore, computeMemberConfidence, computeGroupConfidence, confidenceLevel,
}
