'use strict'

const path = require('node:path')
const { canonicalResourceIdentity, TABLE_LEGACY_DEFAULT_TYPE } = require('../database/resource-identity')
const { readDisguiseMode } = require('../lan/lan-cover')
const { directoryEpisodes, samePath, trustedDirectory } = require('./video-window-files')

const maxEpisodes = 500
const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 255 && !/[\u0000-\u001f\u007f]/.test(value)
const field = value => value && typeof value === 'object' && Object.hasOwn(value, 'value') ? value.value : value

function readRecord(row, type) {
  if (!row) return null
  try {
    const record = JSON.parse(row.jsonData)
    return canonicalResourceIdentity(field(record.resourceType) ?? TABLE_LEGACY_DEFAULT_TYPE[type]) === type ? record : null
  } catch { return null }
}

function inside(directory, file) {
  const relative = path.relative(directory, file)
  return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)
}

function createVideoEpisodeScopeReader({ Database, resolveDatabasePath, resolveMediaPath }) {
  async function resolve(record, source = field(record.resourcePath)) {
    if (typeof source !== 'string' || source.length > 4096 || source.includes('\0')) return null
    const result = await resolveMediaPath(field(record.storageBinding) ?? null, source)
    return result?.success && result.status === 'AVAILABLE' && typeof result.resolvedPath === 'string' ? result.resolvedPath : null
  }

  async function animeEpisodes(record, target) {
    const sourceRoot = field(record.resourcePath) || field(record.folderPath)
    if (typeof sourceRoot !== 'string' || !path.isAbsolute(sourceRoot) ||
        sourceRoot.split(/[\\/]/).some(part => part === '.' || part === '..')) return []
    const directory = await resolve(record, sourceRoot)
    const root = directory && await trustedDirectory(directory)
    if (!root) return []
    const entries = !target ? await directoryEpisodes(root)
      : samePath(path.dirname(target), root) ? [{ file: target }] : []
    const stored = field(record.folderVideos)
    if (Array.isArray(stored)) {
      for (const episode of stored.slice(0, maxEpisodes)) {
        const source = episode?.path
        if (typeof source !== 'string' || !path.isAbsolute(source) ||
            source.split(/[\\/]/).some(part => part === '.' || part === '..')) continue
        const parent = inside(sourceRoot, source) ? sourceRoot : inside(root, source) ? root : null
        if (!parent) continue
        const file = path.join(root, path.relative(parent, source))
        if (!target || samePath(target, file)) entries.push({ file })
      }
    }
    return entries
  }

  return async function readScope(scope, selected) {
    if (!scope || !validId(scope.id)) return []
    let db
    try {
      const databasePath = resolveDatabasePath()
      if (!databasePath) return []
      db = new Database(databasePath, { readonly: true, fileMustExist: true, timeout: 200 })
      if (readDisguiseMode(db) !== false) return []
      let rows
      if (scope.kind === 'group') {
        rows = db.prepare(`
          SELECT m.resourceId AS id, v.jsonData FROM media_group_members m
          JOIN movie v ON v.id = m.resourceId
          WHERE m.groupId = ? AND m.resourceType = 'video'
            AND (? IS NULL OR m.resourceId = ?)
          ORDER BY m.sortOrder, m.resourceId LIMIT ?
        `).all(scope.id, selected?.resourceId ?? null, selected?.resourceId ?? null, maxEpisodes)
      } else if (scope.kind === 'folder') {
        rows = db.prepare(`
          SELECT v.id, v.jsonData FROM movie v
          JOIN resource_folders f ON f.id = CASE WHEN json_valid(v.jsonData) THEN
            coalesce(json_extract(v.jsonData, '$.parentFolderId.value'), json_extract(v.jsonData, '$.parentFolderId')) END
          WHERE f.id = ? AND (? IS NULL OR v.id = ?)
          ORDER BY v.id LIMIT ?
        `).all(scope.id, selected?.resourceId ?? null, selected?.resourceId ?? null, maxEpisodes)
      } else if (scope.kind === 'anime') {
        const record = readRecord(db.prepare('SELECT jsonData FROM animation WHERE id = ?').get(scope.id), 'videoFolder')
        db.close()
        return record && samePath(databasePath, resolveDatabasePath())
          ? await animeEpisodes(record, selected?.file) : []
      } else return []
      db.close()
      const entries = []
      for (const row of rows) {
        const record = readRecord(row, 'video')
        const file = record && await resolve(record)
        if (file) entries.push({ file, resourceId: row.id })
      }
      return samePath(databasePath, resolveDatabasePath()) ? entries : []
    } catch { return [] }
    finally { if (db?.open) db.close() }
  }
}

module.exports = { createVideoEpisodeScopeReader, validId }
